/**
 * A client blocking or unblocking a buddy
 * @class
 */
export class BlockBuddyRequest {
  /**
   * The buddy's name
   */
  public readonly name: string

  /**
   * True to block, false to unblock
   */
  public readonly blocked: boolean

  /**
   * @param name the buddy's name
   * @param blocked true to block
   */
  private constructor(name: string, blocked: boolean) {
    this.name = name
    this.blocked = blocked
  }

  /**
   * A block change
   * @param name the buddy's name
   * @param blocked true to block
   */
  public static of(name: string, blocked: boolean): BlockBuddyRequest {
    return new BlockBuddyRequest(name, blocked)
  }
}
