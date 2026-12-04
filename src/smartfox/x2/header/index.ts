/**
 * Bits of the byte every packet starts with
 */
export const HeaderFlag = {
  /**
   * Always set
   */
  BINARY: 0x80,
  /**
   * Payload is AES encrypted
   */
  ENCRYPTED: 0x40,
  /**
   * Payload is zlib compressed
   */
  COMPRESSED: 0x20,
  /**
   * Packet travels through the HTTP tunnel
   */
  BLUEBOXED: 0x10,
  /**
   * Size field takes 4 bytes
   */
  BIG_SIZED: 0x08,
} as const
