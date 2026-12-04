/**
 * Remembers which unsequenced messages a peer has already seen
 * @class
 */
export class UnsequencedWindow {
  /**
   * How many group numbers the window spans
   */
  public static readonly size: number = 128

  /**
   * One bit per group number
   */
  private readonly bits: Uint32Array

  /**
   * Group number the window starts at
   */
  private base: number

  /**
   * A window that has seen nothing
   */
  public constructor() {
    this.bits = new Uint32Array(UnsequencedWindow.size / 32)
    this.base = 0
  }

  /**
   * Admits a group number that hasn't been seen
   * @param group number the message carries
   */
  public admit(group: number): boolean {
    const index = group % UnsequencedWindow.size
    const word = index >>> 5
    const bit = 1 << (index & 31)

    if (group >= this.base + UnsequencedWindow.size) {
      this.base = group - index
      this.bits.fill(0)
    } else if (group < this.base || ((this.bits[word] ?? 0) & bit) !== 0) {
      return false
    }

    this.bits[word] = (this.bits[word] ?? 0) | bit
    return true
  }
}
