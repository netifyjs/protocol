import { AttributeKey, type Channel } from '@netifyjs/netify'

/**
 * Reasons a disconnect command carries in its reserved byte
 */
export const DisconnectReason = {
  /**
   * The server's application hung up
   */
  LOGIC: 1,

  /**
   * The sender stopped hearing acks
   */
  TIMEOUT: 2,

  /**
   * The server is full
   */
  LIMIT: 3,

  /**
   * The client hung up
   */
  CLIENT: 4,
} as const

/**
 * How a connection ended
 * @class
 */
export class EnetClosure {
  /**
   * Where a connection keeps an ending another shard saw
   */
  private static readonly key: AttributeKey<EnetClosure> =
    new AttributeKey<EnetClosure>('photon:enet:closure')

  /**
   * Whether the other side ended it
   */
  public readonly remote: boolean

  /**
   * Reserved byte of the disconnect command
   */
  public readonly reason: number

  /**
   * @param remote whether the other side ended it
   * @param reason reserved byte of the disconnect command
   */
  private constructor(remote: boolean, reason: number) {
    this.remote = remote
    this.reason = reason
  }

  /**
   * An ending this side chose
   * @param reason reserved byte of the disconnect command
   */
  public static local(reason: number): EnetClosure {
    return new EnetClosure(false, reason)
  }

  /**
   * An ending the other side chose
   * @param reason reserved byte of the disconnect command
   */
  public static remote(reason: number): EnetClosure {
    return new EnetClosure(true, reason)
  }

  /**
   * Leaves an ending on a connection whose client is on another shard
   * @param channel the connection handlers see
   * @param closure how the client's connection ended
   */
  public static note(channel: Channel, closure: EnetClosure): void {
    channel.attributes.set<EnetClosure>(EnetClosure.key, closure)
  }

  /**
   * The ending left on a connection, or null
   * @param channel the connection handlers see
   */
  public static noted(channel: Channel): EnetClosure | null {
    return channel.attributes.get<EnetClosure>(EnetClosure.key)
  }
}
