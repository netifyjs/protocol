/**
 * Reads a packet straight off raw bytes
 */
export type DirectRead<P = object> = (
  bytes: Uint8Array,
  start: number,
  end: number,
) => P
