/**
 * Resolved compression parameters kept on the protocol
 */
export type CompressionConfig = {
  /**
   * Minimum payload size in bytes to compress
   */
  readonly threshold: number

  /**
   * Largest decompressed payload allowed in bytes
   */
  readonly maxDecompressedBytes: number

  /**
   * Maximum decompressed-to-compressed ratio allowed
   */
  readonly maxCompressionRatio: number

  /**
   * Optional Zstd compression level
   */
  readonly level: number | undefined
}
