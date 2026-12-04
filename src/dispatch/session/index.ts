import { AttributeKey, type Channel } from '@netifyjs/netify'

/**
 * One connection and whoever is logged in on it
 * @class
 */
export class Session<U = unknown> {
  /**
   * Where each channel keeps its session
   */
  private static readonly key: AttributeKey<Session> =
    new AttributeKey<Session>('netify:protocol:session')

  /**
   * The connection underneath
   */
  public readonly channel: Channel

  /**
   * Who logged in, or null
   */
  public user: U | null

  /**
   * Starts with nobody logged in
   * @param channel the connection underneath
   */
  private constructor(channel: Channel) {
    this.channel = channel
    this.user = null
  }

  /**
   * The session a channel already has, or a fresh one
   * @param channel the connection to look on
   */
  public static of<U>(channel: Channel): Session<U> {
    const known = channel.attributes.get<Session>(Session.key)
    if (known !== null) return known as Session<U>

    const session = new Session<U>(channel)
    channel.attributes.set<Session>(Session.key, session)
    return session
  }

  /**
   * Sends a packet through the pipeline
   * @param packet anything the codec knows how to encode
   */
  public send(packet: unknown): void {
    this.channel.writeAndFlushSync(packet)
  }

  /**
   * Hangs up
   */
  public close(): Promise<void> {
    return this.channel.close()
  }
}
