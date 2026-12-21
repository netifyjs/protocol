import type { PrefixSize } from '../../../../field/text/prefix/index.ts'

/**
 * Writes fixed-width integers in configured byte order
 * @class
 */
export class IntegerWriter {
  /**
   * Largest length each prefix holds
   */
  public static readonly largest: Readonly<Record<PrefixSize, number>> = {
    1: 0xff,
    2: 0xffff,
    4: 0xffffffff,
  }

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Stores a 1, 2 or 4 byte integer at a buffer offset
   * @param buffer target bytes
   * @param at starting byte offset
   * @param size width in bytes
   * @param value integer to write
   * @param little whether byte order is little endian
   */
  public static put(
    buffer: Uint8Array,
    at: number,
    size: 1 | 2 | 4,
    value: number,
    little: boolean,
  ): void {
    if (size === 1) buffer[at] = value
    else if (size === 2) IntegerWriter.put16(buffer, at, value, little)
    else IntegerWriter.put32(buffer, at, value, little)
  }

  /**
   * Stores the low 16 bits of a number in the byte order
   * @param buffer target bytes
   * @param at where the first byte goes
   * @param value integer to write
   * @param little whether byte order is little endian
   */
  public static put16(
    buffer: Uint8Array,
    at: number,
    value: number,
    little: boolean,
  ): void {
    if (little) {
      buffer[at] = value
      buffer[at + 1] = value >>> 8
      return
    }

    buffer[at] = value >>> 8
    buffer[at + 1] = value
  }

  /**
   * Stores the low 32 bits of a number in the byte order
   * @param buffer target bytes
   * @param at where the first byte goes
   * @param value integer to write
   * @param little whether byte order is little endian
   */
  public static put32(
    buffer: Uint8Array,
    at: number,
    value: number,
    little: boolean,
  ): void {
    if (little) {
      buffer[at] = value
      buffer[at + 1] = value >>> 8
      buffer[at + 2] = value >>> 16
      buffer[at + 3] = value >>> 24
      return
    }

    buffer[at] = value >>> 24
    buffer[at + 1] = value >>> 16
    buffer[at + 2] = value >>> 8
    buffer[at + 3] = value
  }
}
