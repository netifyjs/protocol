/**
 * Encodes multi-byte unsigned and zigzag varints into a byte buffer
 * @class
 */
export class VarintWriter {
  /**
   * Byte count for safe integers encoded via BigInt zigzag
   */
  public static readonly bigZigzagBytes: number = 8

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Encoded byte length of a non-negative safe integer varint
   * @param value non-negative safe integer
   */
  public static uintSize(value: number): number {
    if (value < 0x80) return 1
    if (value < 0x4000) return 2
    if (value < 0x200000) return 3
    if (value < 0x10000000) return 4
    if (value < 0x800000000) return 5
    if (value < 0x40000000000) return 6
    if (value < 0x2000000000000) return 7

    return 8
  }

  /**
   * Writes an unsigned varint at the given offset
   * @param buffer target bytes
   * @param at starting byte offset
   * @param value non-negative safe integer
   */
  public static putUint(buffer: Uint8Array, at: number, value: number): void {
    if (value < 0x80) {
      buffer[at] = value
      return
    }

    if (value < 0x4000) {
      buffer[at] = (value & 0x7f) | 0x80
      buffer[at + 1] = value >>> 7
      return
    }

    let cursor = at
    if (value < 0x100000000) {
      let rest = value >>> 0
      while (rest > 0x7f) {
        buffer[cursor++] = (rest & 0x7f) | 0x80
        rest >>>= 7
      }

      buffer[cursor] = rest
      return
    }

    let rest = value
    while (rest > 0x7f) {
      buffer[cursor++] = (rest % 0x80) | 0x80
      rest = Math.floor(rest / 0x80)
    }

    buffer[cursor] = rest
  }

  /**
   * Writes a zigzag varint outside 52-bit range using BigInt arithmetic
   * @param buffer target bytes
   * @param at starting byte offset
   * @param value safe integer outside direct double range
   */
  public static putBigZigzag(
    buffer: Uint8Array,
    at: number,
    value: number,
  ): void {
    let cursor = at
    let rest = value < 0 ? -BigInt(value) * 2n - 1n : BigInt(value) * 2n
    while (rest > 0x7fn) {
      buffer[cursor++] = Number(rest & 0x7fn) | 0x80
      rest >>= 7n
    }

    buffer[cursor] = Number(rest)
  }
}
