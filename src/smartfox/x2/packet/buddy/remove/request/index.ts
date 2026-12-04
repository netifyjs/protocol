/**
 * Takes a buddy off the list
 * @class
 */
export class RemoveBuddyRequest {
  /**
   * Name of the buddy
   */
  public readonly name: string

  /**
   * @param name name of the buddy
   */
  private constructor(name: string) {
    this.name = name
  }

  /**
   * A buddy to drop
   * @param name name of the buddy
   */
  public static of(name: string): RemoveBuddyRequest {
    return new RemoveBuddyRequest(name)
  }
}
