/**
 * A whisper arriving for one user
 * @class
 */
export class PrivateMessage {
  /**
   * Room the sender is in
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
   * @param room room the sender is in
   * @param user id of who said it
   * @param text what was said
   */
  private constructor(room: number, user: number, text: string) {
    this.room = room
    this.user = user
    this.text = text
  }

  /**
   * A whisper for its recipient
   * @param room room the sender is in
   * @param user id of who said it
   * @param text what was said
   */
  public static of(room: number, user: number, text: string): PrivateMessage {
    return new PrivateMessage(room, user, text)
  }
}
