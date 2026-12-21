import type { PrefixSize } from '../../../field/text/index.ts'

/**
 * Writes values onto the wire one after another
 */
export type ByteWriter = {
  /**
   * A signed 8 bit number
   * @param value what to write
   */
  int8(value: number): unknown

  /**
   * An unsigned 8 bit number
   * @param value what to write
   */
  uint8(value: number): unknown

  /**
   * A signed 16 bit number
   * @param value what to write
   */
  int16(value: number): unknown

  /**
   * An unsigned 16 bit number
   * @param value what to write
   */
  uint16(value: number): unknown

  /**
   * A signed 32 bit number
   * @param value what to write
   */
  int32(value: number): unknown

  /**
   * An unsigned 32 bit number
   * @param value what to write
   */
  uint32(value: number): unknown

  /**
   * A 32 bit float
   * @param value what to write
   */
  float32(value: number): unknown

  /**
   * A 64 bit float
   * @param value what to write
   */
  float64(value: number): unknown

  /**
   * A zigzag varint
   * @param value what to write
   */
  varInt(value: number): unknown

  /**
   * An unsigned varint
   * @param value what to write
   */
  varUint(value: number): unknown

  /**
   * A signed 64 bit number
   * @param value what to write
   */
  int64(value: bigint): unknown

  /**
   * An unsigned 64 bit number
   * @param value what to write
   */
  uint64(value: bigint): unknown

  /**
   * A single byte flag
   * @param value what to write
   */
  boolean(value: boolean): unknown

  /**
   * A length ahead of something
   * @param prefix bytes the length takes
   * @param value the length
   */
  size(prefix: PrefixSize, value: number): unknown

  /**
   * Text behind its length
   * @param value what to write
   * @param prefix bytes the length takes
   */
  string(value: string, prefix?: PrefixSize): unknown

  /**
   * Raw bytes behind their length
   * @param value what to write
   * @param prefix bytes the length takes
   */
  blob(value: Uint8Array, prefix?: PrefixSize): unknown

  /**
   * Raw bytes with nothing in front
   * @param value what to write
   */
  bytes(value: Uint8Array): unknown
}
