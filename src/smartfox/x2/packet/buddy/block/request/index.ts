/**
 * Blocks or unblocks a buddy
 * @class
 */
export class BlockBuddyRequest {
  /**
   * Name of the buddy
   */
  public readonly name: string

  /**
   * Whether to block them
   */
  public readonly blocked: boolean

  /**
   * @param name name of the buddy
   * @param blocked whether to block them
   */
  private constructor(name: string, blocked: boolean) {
    this.name = name
    this.blocked = blocked
  }

  /**
   * A block or an unblock
   * @param name name of the buddy
   * @param blocked whether to block them
   */
  public static of(name: string, blocked: boolean): BlockBuddyRequest {
    return new BlockBuddyRequest(name, blocked)
  }
}
