/**
 * A separator delimited message for a client
 * @class
 */
export class RawReply {
  /**
   * The fields in order
   */
  public readonly values: readonly string[]

  /**
   * @param values the fields in order
   */
  private constructor(values: readonly string[]) {
    this.values = values
  }

  /**
   * A raw message for a client
   * @param values the fields in order
   */
  public static of(values: readonly string[]): RawReply {
    return new RawReply(values)
  }
}
