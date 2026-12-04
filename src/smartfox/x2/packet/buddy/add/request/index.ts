/**
 * Adds a user to the buddy list
 * @class
 */
export class AddBuddyRequest {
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
   * A new buddy
   * @param name name of the buddy
   */
  public static of(name: string): AddBuddyRequest {
    return new AddBuddyRequest(name)
  }
}
