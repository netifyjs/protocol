import type { CompressionConfig } from '../config/index.ts'
import type { BinaryOptions } from '../options/index.ts'

/**
 * Resolves and checks binary protocol framing and compression options
 * @class
 */
export class BinaryLayoutCheck {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Fills default compression parameters from user options, or null
   * @param options how frames are laid out
   * @param maxFrameLength frame limit applied to the protocol
   */
  public static resolveCompression(
    options: BinaryOptions,
    maxFrameLength: number,
  ): CompressionConfig | null {
    if (options.compression === undefined) return null

    return {
      /**
       * Minimum uncompressed size to compress
       */
      threshold: options.compression.threshold ?? 1024,
      /**
       * Maximum decompressed payload size
       */
      maxDecompressedBytes:
        options.compression.maxDecompressedBytes ?? maxFrameLength,
      /**
       * Maximum expansion ratio
       */
      maxCompressionRatio: options.compression.maxCompressionRatio ?? 100,
      /**
       * Optional compression level
       */
      level: options.compression.level,
    }
  }

  /**
   * Why a layout can't be used, or null
   * @param options how frames are laid out
   * @param maxFrameLength frame limit it would get
   * @param largest biggest length its length field holds
   * @param compression resolved compression settings, or null
   */
  public static refusal(
    options: BinaryOptions,
    maxFrameLength: number,
    largest: number,
    compression: CompressionConfig | null,
  ): string | null {
    if (![1, 2, 4].includes(options.length)) return 'Length size is invalid'
    if (![1, 2].includes(options.opcode)) return 'Opcode size is invalid'

    const minFrameLength =
      compression === null ? options.opcode : options.opcode + 1
    if (
      !Number.isInteger(maxFrameLength) ||
      maxFrameLength < minFrameLength ||
      maxFrameLength > largest
    ) {
      return 'Frame length is invalid'
    }

    if (compression !== null) {
      if (
        !Number.isInteger(compression.threshold) ||
        compression.threshold < 0
      ) {
        return 'Compression threshold is invalid'
      }

      if (
        !Number.isInteger(compression.maxDecompressedBytes) ||
        compression.maxDecompressedBytes < options.opcode
      ) {
        return 'Decompressed limit is invalid'
      }

      if (
        !Number.isFinite(compression.maxCompressionRatio) ||
        compression.maxCompressionRatio <= 0
      ) {
        return 'Compression ratio is invalid'
      }

      if (
        compression.level !== undefined &&
        (!Number.isInteger(compression.level) ||
          compression.level < 1 ||
          compression.level > 22)
      ) {
        return 'Compression level is invalid'
      }
    }

    return null
  }
}
