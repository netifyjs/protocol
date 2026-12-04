/**
 * A client saying something to its room
 * @class
 */
export class PublicMessageRequest {
  /**
   * Room it was said in
   */
  public readonly room: number

  /**
   * What was said
   */
  public readonly text: string

  /**
   * @param room room to say it in
   * @param text what to say
   */
  private constructor(room: number, text: string) {
    this.room = room
    this.text = text
  }

  /**
   * A chat line
   * @param room room to say it in
   * @param text what to say
   */
  public static of(room: number, text: string): PublicMessageRequest {
    return new PublicMessageRequest(room, text)
  }
}
