/**
 * Asks a client whether someone may add it
 * @class
 */
export class BuddyPermission {
  /**
   * Who wants to add the client
   */
  public readonly name: string

  /**
   * A note from them, often empty
   */
  public readonly text: string

  /**
   * @param name who wants to add the client
   * @param text a note from them
   */
  private constructor(name: string, text: string) {
    this.name = name
    this.text = text
  }

  /**
   * A buddy request for the client to answer
   * @param name who wants to add the client
   * @param text a note from them
   */
  public static of(name: string, text: string): BuddyPermission {
    return new BuddyPermission(name, text)
  }
}
