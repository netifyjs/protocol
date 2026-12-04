/**
 * A message the protocol has no name for
 * @class
 */
export class UnknownFrame {
  /**
   * The whole message as it arrived
   */
  public readonly text: string

  /**
   * @param text the whole message
   */
  private constructor(text: string) {
    this.text = text
  }

  /**
   * A message passed through untouched
   * @param text the whole message
   */
  public static of(text: string): UnknownFrame {
    return new UnknownFrame(text)
  }
}
