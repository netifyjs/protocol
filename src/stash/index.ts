/**
 * Values worked out while sizing a packet, kept for writing it
 * @class
 */
export class Stash {
  /**
   * Nothing held
   */
  private static readonly none: readonly unknown[] = []

  /**
   * Whose values these are, or null
   */
  private packet: unknown

  /**
   * What sizing worked out, in wire order
   */
  private values: readonly unknown[]

  /**
   * Starts with nothing kept
   */
  public constructor() {
    this.packet = null
    this.values = Stash.none
  }

  /**
   * Keeps the values of a packet
   * @param packet what was sized
   * @param values in wire order
   */
  public keep(packet: object, values: readonly unknown[]): void {
    this.packet = packet
    this.values = values
  }

  /**
   * Hands a packet's values over, or null
   * @param packet what's being written
   */
  public take(packet: object): readonly unknown[] | null {
    if (this.packet !== packet) return null

    const values = this.values
    this.packet = null
    this.values = Stash.none
    return values
  }

  /**
   * Lets go of whatever is kept
   */
  public forget(): void {
    this.packet = null
    this.values = Stash.none
  }
}
