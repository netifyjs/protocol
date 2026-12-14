/**
 * Reads a canonical JSON packet straight off raw bytes, or null
 */
export type ByteReader = (
  bytes: Uint8Array,
  start: number,
  end: number,
) => object | null
