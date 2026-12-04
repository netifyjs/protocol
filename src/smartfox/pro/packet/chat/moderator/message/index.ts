/**
 * A message from a moderator
 * @class
 */
export class ModeratorMessage {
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
   * A moderator message for its audience
   * @param room room it was sent to
   * @param user id of who sent it
   * @param text what was said
   */
  public static of(room: number, user: number, text: string): ModeratorMessage {
    return new ModeratorMessage(room, user, text)
  }
}
