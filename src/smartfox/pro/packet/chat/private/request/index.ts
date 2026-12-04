/**
 * A client whispering to one user
 * @class
 */
export class PrivateMessageRequest {
  /**
   * Room the sender is in
   */
  public readonly room: number

  /**
   * Id of who it's for
   */
  public readonly recipient: number

  /**
   * What was said
   */
  public readonly text: string

  /**
   * @param room room the sender is in
   * @param recipient id of who it's for
   * @param text what to say
   */
  private constructor(room: number, recipient: number, text: string) {
    this.room = room
    this.recipient = recipient
    this.text = text
  }

  /**
   * A whisper
   * @param room room the sender is in
   * @param recipient id of who it's for
   * @param text what to say
   */
  public static of(
    room: number,
    recipient: number,
    text: string,
  ): PrivateMessageRequest {
    return new PrivateMessageRequest(room, recipient, text)
  }
}
