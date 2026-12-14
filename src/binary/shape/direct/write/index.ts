/**
 * Writes a framed packet straight into a byte array
 */
export type DirectWrite = (
  packet: object,
  target: Uint8Array,
  offset: number,
) => number
