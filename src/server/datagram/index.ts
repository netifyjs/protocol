import {
  ReliableBootstrap,
  ShutdownEvent,
  type DatagramChannel,
  type DrainOptions,
  type ReliablePeer,
  type ReliableServer,
} from '@netifyjs/netify'

import type { PacketDispatcher } from '../../dispatch/index.ts'
import type { Protocol, ReliableCodec } from '../../protocol/index.ts'
import { Arrival } from '../../session/arrival/index.ts'
import type { Session } from '../../session/client/session/index.ts'
import type { HandshakeDeadline } from '../deadline/index.ts'
import type { UdpListenOptions } from '../options/index.ts'

/**
 * Reliable UDP side of a protocol server
 * @class
 */
export class DatagramListener {
  /**
   * Milliseconds players get to leave by default
   */
  public static readonly defaultDrainTimeout: number = 5000

  /**
   * Socket and reliability underneath
   */
  private readonly server: ReliableServer

  /**
   * Codec holding the sessions
   */
  private readonly codec: ReliableCodec

  /**
   * Turns new players away
   */
  private readonly gate: { open: boolean }

  /**
   * Drain in progress, or null
   */
  private draining: Promise<void> | null

  /**
   * @param server socket and reliability underneath
   * @param codec codec holding the sessions
   * @param gate turns new players away
   */
  private constructor(
    server: ReliableServer,
    codec: ReliableCodec,
    gate: { open: boolean },
  ) {
    this.server = server
    this.codec = codec
    this.gate = gate
    this.draining = null
  }

  /**
   * Starts listening
   * @param protocol protocol in the server role
   * @param dispatcher handles the packets
   * @param options where and how to listen
   * @param deadline hangs up on slow handshakes, or null
   */
  public static async bind<U>(
    protocol: Protocol,
    dispatcher: PacketDispatcher<U>,
    options: UdpListenOptions,
    deadline: HandshakeDeadline | null,
  ): Promise<DatagramListener> {
    const { reliable, lanes, channel, setup, ...address } = options
    const codec = protocol.reliable(lanes)
    codec.greets((session: Session): void => deadline?.add(session))
    const gate = { open: true }

    const server = await new ReliableBootstrap()
      .options({
        ...reliable,
        /**
         * Turns everyone away during a drain
         * @param from remote address
         */
        admit: (from: string): boolean =>
          gate.open && (reliable?.admit?.(from) ?? true),
      })
      .channelOptions(channel ?? {})
      .handler((socket: DatagramChannel): void => {
        setup?.(socket)
        socket.pipeline
          .addLast<ReliableCodec>('codec', codec)
          .addLast<PacketDispatcher<U>>('dispatcher', dispatcher)
      })
      .bind(address)

    return new DatagramListener(server, codec, gate)
  }

  /**
   * Socket everyone shares
   */
  public get channel(): DatagramChannel {
    return this.server.channel
  }

  /**
   * Port it listens on
   */
  public get port(): number {
    return this.server.channel.localAddress.port
  }

  /**
   * How many players are connected
   */
  public get connections(): number {
    return this.server.handler.peers.size
  }

  /**
   * Session of a peer, or null before there is one
   * @param peer the peer
   */
  public sessionOf<U>(peer: ReliablePeer): Session<U> | null {
    return this.codec.known<U>(peer)
  }

  /**
   * Whether new players can join
   */
  public get isOpen(): boolean {
    return this.gate.open
  }

  /**
   * Public key for clients to pin, or null
   */
  public get publicKey(): Uint8Array | null {
    return this.server.handler.publicKey
  }

  /**
   * Lets players leave on their own first
   * @param options how long to wait
   */
  public async drain(options: DrainOptions = {}): Promise<void> {
    const timeout = options.timeout ?? DatagramListener.defaultDrainTimeout
    if (!Number.isFinite(timeout) || timeout < 0) {
      throw new RangeError('Timeout is invalid')
    }

    this.draining ??= this.wind(timeout, options.signal ?? null)
    await this.draining
  }

  /**
   * Hangs up on everyone and stops
   */
  public async close(): Promise<void> {
    this.gate.open = false
    await this.server.channel.close()
  }

  /**
   * Waits for players to leave, then stops
   * @param timeout how long to wait in ms
   * @param signal ends the wait early, or null
   */
  private async wind(
    timeout: number,
    signal: AbortSignal | null,
  ): Promise<void> {
    this.gate.open = false

    const channel = this.server.channel
    const event = new ShutdownEvent(Date.now() + timeout)
    const sessions = [...this.server.handler.peers].map((peer: ReliablePeer) =>
      this.codec.session<unknown>(channel, peer),
    )
    for (const session of sessions) {
      channel.pipeline.fireChannelRead(Arrival.of(session, event))
    }

    const expiry = Promise.withResolvers<undefined>()
    const expire = (): void => {
      expiry.resolve(undefined)
    }

    const timer = setTimeout(expire, timeout)
    if (signal?.aborted === true) expire()
    signal?.addEventListener('abort', expire)

    try {
      await Promise.race([
        Promise.all(sessions.map((session): Promise<void> => session.closed)),
        channel.closed,
        expiry.promise,
      ])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', expire)
    }

    await this.close()
  }
}
