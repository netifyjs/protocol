/**
 * Reads a packet straight off canonical XML bytes, or null
 */
export type XmlByteReader = (
  bytes: Uint8Array,
  start: number,
  end: number,
) => object | null
