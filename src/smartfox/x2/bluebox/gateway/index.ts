import {
  AttributeKey,
  Channel,
  type ChannelSetup,
  type ShardLink,
} from '@netifyjs/netify'

import { Courier } from '../../../../scale/courier/index.ts'
import { Switchboard } from '../../../../scale/switchboard/index.ts'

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
   * Quiet time before a session is dropped, 60000 ms by default
   */
  readonly timeout?: number

  /**
   * Longest a poll is held open for data, 25000 ms by default
   */
  readonly hold?: number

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
  public static readonly topic: string = 'netify:protocol:smartfox2x:bluebox'

  /**
   * Marks a connection that's tunnelled over HTTP
   */
  private static readonly tunnelled: AttributeKey<boolean> =
    new AttributeKey<boolean>('netify:protocol:smartfox2x:bluebox')

  /**
   * Path the client posts to
   */
  public static readonly path: string = '/BlueBox/BlueBox.do'

  /**
   * Form field the client puts its request in
   */
  public static readonly field: string = 'sfsHttp'

  /**
   * What a client with no session is told
   */
  public static readonly lost: string = 'err01|Invalid http session !'

  /**
   * What a poll with nothing waiting is told
   */
  public static readonly idle: string = 'poll|null'

  /**
   * What stands in for a missing field
   */
  private static readonly nothing: string = 'null'

  /**
   * Builds the pipeline of each tunnelled connection
   */
  private readonly setup: ChannelSetup

  /**
   * Quiet time before a session is dropped, in ms
   */
  private readonly timeout: number

  /**
   * Longest a poll is held open for data, in ms
   */
  private readonly hold: number

  /**
   * Open sessions by id
   */
  private readonly sessions: Map<string, BlueBoxSession>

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
    const timeout = options.timeout ?? 60_000
    const hold = options.hold ?? 25_000
    if (!(timeout > 0)) throw new RangeError('Timeout is invalid')
    if (!(hold >= 0) || hold >= timeout) throw new RangeError('Hold is invalid')

    this.setup = options.setup
    this.timeout = timeout
    this.hold = hold
    this.sessions = new Map<string, BlueBoxSession>()
    this.switchboard = Switchboard.of<Forwarded, string>(
      options.link ?? null,
      options.topic ?? BlueBox.topic,
      (forwarded: Forwarded): Promise<string> =>
        this.handle(forwarded.request, forwarded.address, forwarded.port),
    )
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
    const [id = '', command = '', data = BlueBox.nothing] = request.split('|')
    if (command === 'connect') return this.connect(address, port, now)

    const elsewhere = this.switchboard.route(id, { request, address, port })
    if (elsewhere !== null) return this.relayed(elsewhere)

    const session = this.sessions.get(id)
    if (session === undefined) return BlueBox.lost

    session.seen = now

    switch (command) {
      case 'poll':
        return this.poll(session)
      case 'data':
        if (data !== BlueBox.nothing) {
          await session.channel.handleData(Buffer.from(data, 'base64'))
        }

        return ''
      case 'disconnect':
        await this.drop(session)
        return ''
      default:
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

    return `connect|${id}`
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
    const waiting = await session.transport.take(this.hold)
    session.seen = performance.now()

    if (waiting.length > 0) {
      return `poll|${Buffer.from(waiting).toString('base64')}`
    }

    if (!session.transport.ended) return BlueBox.idle

    await this.drop(session)
    return BlueBox.lost
  }

  /**
   * Closes a session's connection and forgets it
   * @param session what to drop
   */
  private async drop(session: BlueBoxSession): Promise<void> {
    if (!this.sessions.delete(session.id)) return

    session.transport.end()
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
