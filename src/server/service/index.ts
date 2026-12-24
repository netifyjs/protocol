import {
  ReliablePeer,
  ServerBootstrap,
  WebSocketBootstrap,
  type Channel,
  type DrainOptions,
  type ServerChannel,
  type WebSocketChannel,
  type WebSocketServer,
} from '@netifyjs/netify'

import type { PacketDispatcher } from '../../dispatch/index.ts'
import type { PacketCodec, Protocol } from '../../protocol/index.ts'
import { Session } from '../../session/client/session/index.ts'
import type { ResumeTerms } from '../../session/index.ts'
import type { SessionStore } from '../../session/store/index.ts'
import { News } from '../../news/index.ts'
import type { PlayerNamer } from '../../sync/probe/world/index.ts'
import { HandshakeDeadline } from '../deadline/index.ts'
import { DatagramListener } from '../datagram/index.ts'
import type {
  ProtocolServerOptions,
  TcpListenOptions,
  WebSocketListenOptions,
} from '../options/index.ts'
import { ServerProbe } from '../probe/service/index.ts'
import { Suspension } from '../suspension/index.ts'

/**
 * Serves one protocol over any mix of transports
 * @class
 */
export class ProtocolServer<U = unknown> {
  /**
   * Protocol it serves
   */
  public readonly protocol: Protocol

  /**
   * TCP or TLS listener, or null
   */
  public readonly tcp: ServerChannel | null

  /**
   * WebSocket listener, or null
   */
  public readonly websocket: WebSocketServer | null

  /**
   * Reliable UDP listener, or null
   */
  public readonly udp: DatagramListener | null

  /**
   * Handles packets from every transport
   */
  public readonly dispatcher: PacketDispatcher<U>

  /**
   * How dropped sessions come back, or null
   */
  private resume: ResumeTerms | null

  /**
   * Hangs up on slow handshakes, or null
   */
  private readonly deadline: HandshakeDeadline | null

  /**
   * Names the sessions for tools
   */
  private readonly naming: Pick<ProtocolServerOptions<U>, 'nameOf'>

  /**
   * @param protocol protocol it serves
   * @param dispatcher handles packets from every transport
   * @param resume how dropped sessions come back, or null
   * @param tcp TCP or TLS listener, or null
   * @param websocket WebSocket listener, or null
   * @param udp reliable UDP listener, or null
   * @param sessions holds sessions between two servers, or null
   * @param deadline hangs up on slow handshakes, or null
   * @param naming names the sessions for tools
   */
  private constructor(
    protocol: Protocol,
    dispatcher: PacketDispatcher<U>,
    resume: ResumeTerms | null,
    tcp: ServerChannel | null,
    websocket: WebSocketServer | null,
    udp: DatagramListener | null,
    sessions: SessionStore | null,
    deadline: HandshakeDeadline | null,
    naming: Pick<ProtocolServerOptions<U>, 'nameOf'>,
  ) {
    this.protocol = protocol
    this.dispatcher = dispatcher
    this.resume = resume
    this.tcp = tcp
    this.websocket = websocket
    this.udp = udp
    this.deadline = deadline
    this.naming = naming

    resume?.start(sessions)
  }

  /**
   * Starts every listener asked for
   * @param options what to serve and where
   */
  public static async listen<U = unknown>(
    options: ProtocolServerOptions<U>,
  ): Promise<ProtocolServer<U>> {
    const reason = ProtocolServer.refusal<U>(options)
    if (reason !== null) throw new Error(reason)

    const { protocol, dispatcher } = options
    const deadline = ProtocolServer.deadlineOf<U>(options)
    const [tcp, websocket, udp] = await Promise.allSettled([
      options.tcp === undefined
        ? null
        : ProtocolServer.bindTcp<U>(
            protocol,
            dispatcher,
            options.tcp,
            deadline,
          ),
      options.websocket === undefined
        ? null
        : ProtocolServer.bindWebSocket<U>(
            protocol,
            dispatcher,
            options.websocket,
            deadline,
          ),
      options.udp === undefined
        ? null
        : DatagramListener.bind<U>(protocol, dispatcher, options.udp, deadline),
    ])

    if (
      tcp.status === 'fulfilled' &&
      websocket.status === 'fulfilled' &&
      udp.status === 'fulfilled'
    ) {
      const server = new ProtocolServer<U>(
        protocol,
        dispatcher,
        protocol.resume,
        tcp.value,
        websocket.value,
        udp.value,
        options.sessions ?? null,
        deadline,
        options,
      )

      News.server<U>(server)
      return server
    }

    deadline?.close()
    const failures: unknown[] = []
    for (const outcome of [tcp, websocket, udp]) {
      if (outcome.status === 'rejected') failures.push(outcome.reason)
      else await outcome.value?.close()
    }

    throw new Error('Listen failed', { cause: failures[0] })
  }

  /**
   * How many players are connected
   */
  public get connections(): number {
    return (
      (this.tcp?.connections ?? 0) +
      (this.websocket?.connections ?? 0) +
      (this.udp?.connections ?? 0)
    )
  }

  /**
   * Counts the packets going in and out
   * @param namer names the players, nameOf by default
   */
  public probe(
    namer: PlayerNamer = (session): string | null =>
      this.nameOf(session as Session<U>),
  ): ServerProbe<U> {
    return new ServerProbe<U>(this.protocol, this.dispatcher, namer)
  }

  /**
   * What to call a session, or null
   * @param session who it is
   */
  public nameOf(session: Session<U>): string | null {
    const name = this.naming.nameOf?.(session) ?? null
    if (name !== null) return name

    const { user } = session
    return typeof user === 'object' &&
      user !== null &&
      'name' in user &&
      typeof user.name === 'string'
      ? user.name
      : null
  }

  /**
   * Session on a connection, or null before there is one
   * @param connection a channel, or a peer on UDP
   */
  public sessionOf(connection: Channel | ReliablePeer): Session<U> | null {
    return connection instanceof ReliablePeer
      ? (this.udp?.sessionOf<U>(connection) ?? null)
      : Session.on<U>(connection)
  }

  /**
   * Lets players leave on their own first
   * @param options how long to wait
   */
  public async drain(options: DrainOptions = {}): Promise<void> {
    this.release()
    await Promise.all([
      this.tcp?.drain(options),
      this.websocket?.drain(options),
      this.udp?.drain(options),
    ])
    this.deadline?.close()
  }

  /**
   * Stores every session for the next server and closes
   * @param timeout how long running handlers get in ms
   */
  public async suspend(timeout = 5000): Promise<number> {
    const { resume } = this
    if (resume?.keeps !== true) throw new Error('Server has no session store')
    if (!Number.isFinite(timeout) || timeout < 0) {
      throw new RangeError('Timeout is invalid')
    }

    resume.halt()
    try {
      return await new Suspension(resume, timeout).run()
    } finally {
      await this.close()
    }
  }

  /**
   * Hangs up on everyone and stops
   */
  public async close(): Promise<void> {
    this.release()
    await Promise.all([
      this.tcp?.close(),
      this.websocket?.close(),
      this.udp?.close(),
    ])
    this.deadline?.close()
  }

  /**
   * Stops waiting for dropped players
   */
  private release(): void {
    this.resume?.stop()
    this.resume = null
  }

  /**
   * Starts the TCP or TLS listener
   * @param protocol protocol in the server role
   * @param dispatcher handles the packets
   * @param options where and how to listen
   */
  private static bindTcp<U>(
    protocol: Protocol,
    dispatcher: PacketDispatcher<U>,
    options: TcpListenOptions,
    deadline: HandshakeDeadline | null,
  ): Promise<ServerChannel> {
    return new ServerBootstrap()
      .options(options)
      .childOptions(options.channel ?? {})
      .childHandler((channel: Channel): void => {
        options.setup?.(channel)
        channel.pipeline
          .addLast('codec', protocol.codec())
          .addLast<PacketDispatcher<U>>('dispatcher', dispatcher)
        deadline?.add(Session.of<unknown>(channel))
      })
      .bind(options)
  }

  /**
   * Starts the WebSocket listener
   * @param protocol protocol in the server role
   * @param dispatcher handles the packets
   * @param options where and how to listen
   */
  private static bindWebSocket<U>(
    protocol: Protocol,
    dispatcher: PacketDispatcher<U>,
    options: WebSocketListenOptions,
    deadline: HandshakeDeadline | null,
  ): Promise<WebSocketServer> {
    return new WebSocketBootstrap()
      .options({ maxPayloadLength: protocol.largestFrame, ...options })
      .childOptions(options.channel ?? {})
      .childHandler((channel: WebSocketChannel): void => {
        options.setup?.(channel)
        channel.pipeline
          .addLast<PacketCodec>('codec', protocol.websocket())
          .addLast<PacketDispatcher<U>>('dispatcher', dispatcher)
        deadline?.add(Session.of<unknown>(channel))
      })
      .bind(options)
  }

  /**
   * What hangs up on slow handshakes, or null if there's nothing to wait for
   * @param options what to serve and where
   */
  private static deadlineOf<U>(
    options: ProtocolServerOptions<U>,
  ): HandshakeDeadline | null {
    const { protocol } = options
    const timeout = options.handshakeTimeout ?? HandshakeDeadline.defaultTimeout
    if (timeout === 0) return null
    if (protocol.handshake === null && protocol.resume === null) return null

    return new HandshakeDeadline(timeout)
  }

  /**
   * Why this can't be served, or null
   * @param options what to serve and where
   */
  private static refusal<U>(options: ProtocolServerOptions<U>): string | null {
    if (options.protocol.role !== 'server') return 'Protocol is not for servers'
    if (
      options.tcp === undefined &&
      options.websocket === undefined &&
      options.udp === undefined
    ) {
      return 'Nothing to listen on'
    }

    const { handshakeTimeout = 0 } = options
    if (
      !Number.isInteger(handshakeTimeout) ||
      handshakeTimeout < 0 ||
      handshakeTimeout > 2 ** 31 - 1
    ) {
      return 'Handshake timeout is invalid'
    }

    if (options.sessions !== undefined && options.protocol.resume === null) {
      return 'Sessions need resumable()'
    }

    return null
  }
}
