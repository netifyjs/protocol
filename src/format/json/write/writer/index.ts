/**
 * Writes a canonical JSON packet and delimiter straight into bytes, or -1
 */
export type ByteWriter = (
  packet: object,
  target: Uint8Array,
  offset: number,
) => number
