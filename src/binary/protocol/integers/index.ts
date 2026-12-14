/**
 * Reads and writes 1, 2 or 4 byte unsigned integers in wire order
 * @class
 */
export class WireIntegers {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Reads a 1, 2 or 4 byte unsigned integer
   * @param bytes source array
   * @param offset starting byte index
   * @param width byte width
   * @param little whether byte order is little endian
   */
  public static read(
    bytes: Uint8Array,
    offset: number,
    width: 1 | 2 | 4,
    little: boolean,
  ): number {
    if (width === 1) return bytes[offset] ?? 0
    if (width === 2) {
      const first = bytes[offset] ?? 0
      const second = bytes[offset + 1] ?? 0
      return little ? first | (second << 8) : (first << 8) | second
    }

    const first = bytes[offset] ?? 0
    const second = bytes[offset + 1] ?? 0
    const third = bytes[offset + 2] ?? 0
    const fourth = bytes[offset + 3] ?? 0
    return little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }

  /**
   * Writes a 1, 2 or 4 byte unsigned integer
   * @param target destination array
   * @param offset starting byte index
   * @param width byte width
   * @param value integer value
   * @param little whether byte order is little endian
   */
  public static put(
    target: Uint8Array,
    offset: number,
    width: 1 | 2 | 4,
    value: number,
    little: boolean,
  ): void {
    if (width === 1) {
      target[offset] = value
      return
    }

    if (width === 2) {
      if (little) {
        target[offset] = value
        target[offset + 1] = value >>> 8
      } else {
        target[offset] = value >>> 8
        target[offset + 1] = value
      }

      return
    }

    if (little) {
      target[offset] = value
      target[offset + 1] = value >>> 8
      target[offset + 2] = value >>> 16
      target[offset + 3] = value >>> 24
      return
    }

    target[offset] = value >>> 24
    target[offset + 1] = value >>> 16
    target[offset + 2] = value >>> 8
    target[offset + 3] = value
  }
}
