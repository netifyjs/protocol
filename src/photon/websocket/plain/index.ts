/**
 * A bare string between JSON messages, such as the session id
 * @class
 */
export class PlainText {
  /**
   * The string
   */
  public readonly text: string

  /**
   * @param text the string
   */
  private constructor(text: string) {
    this.text = text
  }

  /**
   * Wraps a string
   * @param text the string
   */
  public static of(text: string): PlainText {
    return new PlainText(text)
  }
}
