/**
 * Writes a canonical XML packet and delimiter straight into bytes, or -1
 */
export type XmlByteWriter = (
  packet: object,
  target: Uint8Array,
  offset: number,
) => number
