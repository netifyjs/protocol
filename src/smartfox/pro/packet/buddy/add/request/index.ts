/**
 * A client adding someone to its buddy list
 * @class
 */
export class AddBuddyRequest {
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
   * A request to add a buddy
   * @param name the buddy's name
   */
  public static of(name: string): AddBuddyRequest {
    return new AddBuddyRequest(name)
  }
}
