/**
 * A client taking someone off its buddy list
 * @class
 */
export class RemoveBuddyRequest {
  /**
   * The buddy's name
   */
  public readonly name: string

  /**
   * @param name the buddy's name
   */
  private constructor(name: string) {
    this.name = name
  }

  /**
   * A request to remove a buddy
   * @param name the buddy's name
   */
  public static of(name: string): RemoveBuddyRequest {
    return new RemoveBuddyRequest(name)
  }
}
