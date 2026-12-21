/**
 * A union value that says which member it is, for wires that can't tell
 * @class
 */
export class TreeTag {
  /**
   * The member's index
   */
  public readonly index: number

  /**
   * The member's value as a plain tree
   */
  public readonly value: unknown

  /**
   * @param index the member's index
   * @param value the member's value as a plain tree
   */
  private constructor(index: number, value: unknown) {
    this.index = index
    this.value = value
  }

  /**
   * Tags a member's value
   * @param index the member's index
   * @param value the member's value as a plain tree
   */
  public static of(index: number, value: unknown): TreeTag {
    return new TreeTag(index, value)
  }
}
