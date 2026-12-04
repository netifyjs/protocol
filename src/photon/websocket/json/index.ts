/**
 * One JSON value as the JavaScript SDK sends it
 * @class
 */
export class JsonText {
  /**
   * Comes before the JSON in a frame
   */
  public static readonly MARKER: string = '~j~'

  /**
   * The parsed value
   */
  public readonly value: unknown

  /**
   * @param value the parsed value
   */
  private constructor(value: unknown) {
    this.value = value
  }

  /**
   * Wraps a value
   * @param value anything JSON can hold
   */
  public static of(value: unknown): JsonText {
    return new JsonText(value)
  }

  /**
   * Reads the JSON that follows a marker
   * @param text JSON text
   */
  public static parse(text: string): JsonText {
    try {
      return new JsonText(JSON.parse(text))
    } catch (cause) {
      throw new Error('Invalid JSON', { cause })
    }
  }

  /**
   * The marker and the value as JSON text
   */
  public payload(): string {
    return `${JsonText.MARKER}${JSON.stringify(this.value)}`
  }
}
