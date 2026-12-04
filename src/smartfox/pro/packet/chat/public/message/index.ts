/**
 * Something said out loud in a room
 * @class
 */
export class PublicMessage {
  /**
   * Room it was said in
   */
  public readonly room: number

  /**
   * Id of who said it
   */
  public readonly user: number

  /**
   * What was said
   */
  public readonly text: string

  /**
   * @param room room it was said in
   * @param user id of who said it
   * @param text what was said
   */
  private constructor(room: number, user: number, text: string) {
    this.room = room
    this.user = user
    this.text = text
  }

  /**
   * A chat line for the room
   * @param room room it was said in
   * @param user id of who said it
   * @param text what was said
   */
  public static of(room: number, user: number, text: string): PublicMessage {
    return new PublicMessage(room, user, text)
  }
}
