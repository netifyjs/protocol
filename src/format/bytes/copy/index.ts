/**
 * Copies bytes out of any array, Node's Buffer included
 * @class
 */
export class ByteCopy {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Copies a range into an array of its own
   * @param bytes where the range is
   * @param start its first byte
   * @param end index just past it
   */
  public static of(
    bytes: Uint8Array,
    start = 0,
    end: number = bytes.length,
  ): Uint8Array {
    return bytes.constructor === Uint8Array
      ? bytes.slice(start, end)
      : new Uint8Array(bytes.subarray(start, end))
  }
}
