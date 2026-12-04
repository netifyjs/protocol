/**
 * A message from the server administrator
 * @class
 */
export class AdminMessage {
  /**
   * Room it was sent to
   */
  public readonly room: number

  /**
   * Id of who sent it
   */
  public readonly user: number

  /**
   * What was said
   */
  public readonly text: string

  /**
   * @param room room it was sent to
   * @param user id of who sent it
   * @param text what was said
   */
  private constructor(room: number, user: number, text: string) {
    this.room = room
    this.user = user
    this.text = text
  }

  /**
   * An administrator message
   * @param room room it was sent to
   * @param user id of who sent it
   * @param text what was said
   */
  public static of(room: number, user: number, text: string): AdminMessage {
    return new AdminMessage(room, user, text)
  }
}
