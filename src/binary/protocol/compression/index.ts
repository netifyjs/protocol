/**
 * Threshold Zstd compression settings for framed binary packets
 */
export type BinaryCompressionOptions = {
  /**
   * Minimum uncompressed payload size in bytes to compress, 1024 by default
   */
  readonly threshold?: number

  /**
   * Largest decompressed payload allowed in bytes, maxFrameLength by default
   */
  readonly maxDecompressedBytes?: number

  /**
   * Maximum decompressed-to-compressed ratio allowed, 100 by default
   */
  readonly maxCompressionRatio?: number

  /**
   * Zstd compression level from 1 to 22
   */
  readonly level?: number
}
