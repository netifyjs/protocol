import {
  AttributeKey,
  Channel,
  type ChannelSetup,
  type ShardLink,
} from '@netifyjs/netify'

import { Courier } from '../../../../scale/courier/index.ts'
import { Switchboard } from '../../../../scale/switchboard/index.ts'

import { SmartFoxPro } from '../../protocol/index.ts'
import { BlueBoxSession } from '../session/index.ts'
import { BlueBoxTransport } from '../transport/index.ts'

/**
 * How the HTTP tunnel is set up
 */
export type BlueBoxOptions = {
  /**
   * Builds the pipeline of each tunnelled connection
   */
  readonly setup: ChannelSetup

  /**
   * Quiet time before a session is dropped, 30000 ms by default
   */
  readonly timeout?: number

  /**
   * What crossdomain.xml answers, null to switch it off
   */
  readonly policy?: string | null

  /**
   * Connects the server's shards
   */
  readonly link?: ShardLink | null

  /**
   * Goes in front of the link topics the tunnel uses
   */
  readonly topic?: string
}

/**
 * A client's request as it travels to the shard that holds its session
 */
type Forwarded = {
  /**
   * The form field's value
   */
  readonly request: string

  /**
   * Where the request came from
   */
  readonly address: string

  /**
   * Port the request came from
   */
  readonly port: number
}

/**
 * Lets clients that can't open a socket talk over HTTP requests
 * @class
 */
export class BlueBox {
  /**
   * Goes in front of the link topics the tunnel uses by default
   */
  public static readonly topic: string = 'netify:protocol:smartfox:bluebox'

  /**
   * Marks a connection that's tunnelled over HTTP
   */
  private static readonly tunnelled: AttributeKey<boolean> =
    new AttributeKey<boolean>('netify:protocol:smartfox:bluebox')

  /**
   * Path the client posts to
   */
  public static readonly path: string = '/BlueBox/HttpBox.do'

  /**
   * Form field the client puts its request in
   */
  public static readonly field: string = 'sfsHttp'

  /**
   * What a client with no session is told
   */
  public static readonly lost: string = 'ERR#01'

  /**
   * What a poll with nothing waiting is told
   */
  public static readonly idle: string = 'ok'

  /**
   * Length of a session id
   */
  private static readonly idLength: number = 32

  /**
   * What crossdomain.xml answers, or null
   */
  public readonly policy: string | null

  /**
   * Builds the pipeline of each tunnelled connection
   */
  private readonly setup: ChannelSetup

  /**
   * Quiet time before a session is dropped, in ms
   */
  private readonly timeout: number

  /**
   * Open sessions by id
   */
  private readonly sessions: Map<string, BlueBoxSession>

  /**
   * Turns client text into bytes
   */
  private readonly encoder: TextEncoder

  /**
   * Looks for quiet sessions
   */
  private readonly sweeper: Timer

  /**
   * Finds the shard that holds a session
   */
  private readonly switchboard: Switchboard<Forwarded, string>

  /**
   * @param options how the tunnel is set up
   */
  private constructor(options: BlueBoxOptions) {
    const timeout = options.timeout ?? 30_000
    if (!(timeout > 0)) throw new RangeError('Timeout is invalid')

    this.policy =
      options.policy === undefined ? SmartFoxPro.defaultPolicy : options.policy
    this.setup = options.setup
    this.timeout = timeout
    this.sessions = new Map<string, BlueBoxSession>()
    this.switchboard = Switchboard.of<Forwarded, string>(
      options.link ?? null,
      options.topic ?? BlueBox.topic,
      (forwarded: Forwarded): Promise<string> =>
        this.handle(forwarded.request, forwarded.address, forwarded.port),
    )
    this.encoder = new TextEncoder()
    this.sweeper = setInterval(
      (): void => {
        void this.sweep()
      },
      Math.max(10, timeout / 4),
    )
    this.sweeper.unref()
  }

  /**
   * A tunnel with no sessions
   * @param options how the tunnel is set up
   */
  public static of(options: BlueBoxOptions): BlueBox {
    return new BlueBox(options)
  }

  /**
   * Whether a connection is tunnelled over HTTP
   * @param channel the connection handlers see
   */
  public static carries(channel: Channel): boolean {
    return channel.attributes.get<boolean>(BlueBox.tunnelled) === true
  }

  /**
   * How many sessions are open
   */
  public get size(): number {
    return this.sessions.size
  }

  /**
   * Answers one request from a client
   * @param request the form field's value
   * @param address where the request came from
   * @param port port the request came from
   * @param now current time in ms
   */
  public async handle(
    request: string,
    address: string,
    port: number,
    now: number = performance.now(),
  ): Promise<string> {
    if (request === 'connect') return this.connect(address, port, now)

    const id = request.slice(0, BlueBox.idLength)
    const elsewhere = this.switchboard.route(id, { request, address, port })
    if (elsewhere !== null) return this.relayed(elsewhere)

    const session = this.sessions.get(id)
    if (session === undefined) return BlueBox.lost

    session.seen = now

    const message = request.slice(BlueBox.idLength)
    switch (message) {
      case 'poll':
        return this.poll(session)
      case 'disconnect':
        await this.drop(session)
        return ''
      default:
        await session.channel.handleData(this.encoder.encode(`${message}\0`))
        return ''
    }
  }

  /**
   * Drops every session and stops looking for quiet ones
   */
  public async shutdown(): Promise<void> {
    clearInterval(this.sweeper)
    this.switchboard.close()

    for (const session of [...this.sessions.values()]) {
      await this.drop(session)
    }
  }

  /**
   * Opens a session and tells the client its id
   * @param address where the request came from
   * @param port port the request came from
   * @param now current time in ms
   */
  private async connect(
    address: string,
    port: number,
    now: number,
  ): Promise<string> {
    const id = this.switchboard.mint()
    const transport = new BlueBoxTransport(address, port)
    const channel = new Channel(transport)
    channel.attributes.set<boolean>(BlueBox.tunnelled, true)

    this.sessions.set(id, BlueBoxSession.of(id, channel, transport, now))
    await channel.activate(this.setup)

    return `#${id}`
  }

  /**
   * The answer of the shard that holds a session
   * @param answer what that shard is asked
   */
  private async relayed(answer: Promise<string>): Promise<string> {
    try {
      return await answer
    } catch (cause) {
      if (cause instanceof Error && cause.message === Courier.down) {
        return BlueBox.lost
      }

      throw new Error('Tunnel request failed', { cause })
    }
  }

  /**
   * Hands a client everything that's waiting for it
   * @param session who's polling
   */
  private async poll(session: BlueBoxSession): Promise<string> {
    const waiting = session.transport.drain()
    if (waiting.length > 0) return waiting
    if (!session.transport.ended) return BlueBox.idle

    await this.drop(session)
    return BlueBox.lost
  }

  /**
   * Closes a session's connection and forgets it
   * @param session what to drop
   */
  private async drop(session: BlueBoxSession): Promise<void> {
    this.sessions.delete(session.id)
    await session.channel.handleClose()
  }

  /**
   * Drops sessions that stopped polling
   * @param now current time in ms
   */
  private async sweep(now: number = performance.now()): Promise<void> {
    for (const session of [...this.sessions.values()]) {
      if (now - session.seen >= this.timeout) await this.drop(session)
    }
  }
}
