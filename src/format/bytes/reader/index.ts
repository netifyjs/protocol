import type { PrefixSize } from '../../../field/text/index.ts'

/**
 * Reads values off the wire one after another
 */
export type ByteReader = {
  /**
   * Bytes left in the packet
   */
  readonly remaining: number

  /**
   * A signed 8 bit number
   */
  int8(): number

  /**
   * An unsigned 8 bit number
   */
  uint8(): number

  /**
   * A signed 16 bit number
   */
  int16(): number

  /**
   * An unsigned 16 bit number
   */
  uint16(): number

  /**
   * A signed 32 bit number
   */
  int32(): number

  /**
   * An unsigned 32 bit number
   */
  uint32(): number

  /**
   * A 32 bit float
   */
  float32(): number

  /**
   * A 64 bit float
   */
  float64(): number

  /**
   * A zigzag varint
   */
  varInt(): number

  /**
   * An unsigned varint
   */
  varUint(): number

  /**
   * A signed 64 bit number
   */
  int64(): bigint

  /**
   * An unsigned 64 bit number
   */
  uint64(): bigint

  /**
   * A length read ahead of something
   * @param prefix bytes the length takes
   */
  size(prefix: PrefixSize): number

  /**
   * Text behind its length
   * @param prefix bytes the length takes
   */
  string(prefix?: PrefixSize): string

  /**
   * Raw bytes behind their length
   * @param prefix bytes the length takes
   */
  blob(prefix?: PrefixSize): Uint8Array

  /**
   * A copy of the next bytes
   * @param size how many
   */
  bytes(size: number): Uint8Array

  /**
   * A copy of everything left
   */
  rest(): Uint8Array

  /**
   * A UUID
   */
  uuid(): string

  /**
   * Steps into a nested packet
   */
  enter(): void

  /**
   * Steps back out of a nested packet
   */
  leave(): void
}
