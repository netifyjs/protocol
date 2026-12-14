import { zstdDecompressSync } from 'node:zlib'

import { DecoderError, EncoderError, Runtime } from '@netifyjs/netify'

import type { CompressionConfig } from '../config/index.ts'
import { WireIntegers } from '../integers/index.ts'

/**
 * Zstd frame validation, compression and bounded decompression
 * @class
 */
export class BinaryZstd {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Compresses a raw opcode-and-body slice into a framed Zstd packet, or null
   * @param raw uncompressed opcode and body bytes
   * @param config compression settings
   * @param maxFrameLength largest frame body allowed
   * @param lengthSize bytes in the frame length prefix
   * @param little whether wire integers are little endian
   */
  public static compress(
    raw: Uint8Array,
    config: CompressionConfig,
    maxFrameLength: number,
    lengthSize: 1 | 2 | 4,
    little: boolean,
  ): Uint8Array | null {
    const rawLength = raw.length
    const compressed = Runtime.current.zstdCompressSync(raw, config.level)
    if (
      compressed.length >= rawLength ||
      rawLength > compressed.length * config.maxCompressionRatio
    ) {
      return null
    }

    const frameSize = 1 + compressed.length
    if (frameSize > maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    const out = new Uint8Array(lengthSize + frameSize)
    WireIntegers.put(out, 0, lengthSize, frameSize, little)
    out[lengthSize] = 1
    out.set(compressed, lengthSize + 1)
    return out
  }

  /**
   * Validates and decompresses one Zstd payload within configured limits
   * @param compressed compressed payload bytes
   * @param config compression settings
   * @param opcodeSize bytes in the wire opcode
   */
  public static decompress(
    compressed: Uint8Array,
    config: CompressionConfig,
    opcodeSize: 1 | 2,
  ): Uint8Array {
    const compressedLength = compressed.length
    if (compressedLength === 0) throw new DecoderError('Frame is too short')
    if (
      compressedLength >= 4 &&
      ((compressed[0] ?? 0) & 0xf0) === 0x50 &&
      compressed[1] === 0x2a &&
      compressed[2] === 0x4d &&
      compressed[3] === 0x18
    ) {
      throw new DecoderError('Compressed frame is invalid')
    }

    if (
      compressedLength < 4 ||
      compressed[0] !== 0x28 ||
      compressed[1] !== 0xb5 ||
      compressed[2] !== 0x2f ||
      compressed[3] !== 0xfd
    ) {
      throw new DecoderError('Decompression failed')
    }

    const declared = BinaryZstd.contentSize(compressed)
    if (declared === null) {
      throw new DecoderError('Compressed frame is invalid')
    }

    if (declared > config.maxDecompressedBytes) {
      throw new DecoderError('Decompressed frame is too large')
    }

    const ratioLimit = compressedLength * config.maxCompressionRatio
    if (declared > ratioLimit) {
      throw new DecoderError('Compression ratio is too high')
    }

    if (declared < opcodeSize) {
      throw new DecoderError('Frame is too short')
    }

    const maxOutputLength = Math.min(
      config.maxDecompressedBytes,
      Math.floor(ratioLimit),
    )
    let decompressed: Uint8Array
    try {
      decompressed = zstdDecompressSync(compressed, {
        /**
         * Hard cap on decompressed output bytes
         */
        maxOutputLength,
      })
    } catch (cause) {
      if (
        typeof cause === 'object' &&
        cause !== null &&
        'code' in cause &&
        cause.code === 'ERR_BUFFER_TOO_LARGE'
      ) {
        if (config.maxDecompressedBytes <= ratioLimit) {
          throw new DecoderError('Decompressed frame is too large', { cause })
        }

        throw new DecoderError('Compression ratio is too high', { cause })
      }

      throw new DecoderError('Decompression failed', { cause })
    }

    if (decompressed.length > config.maxDecompressedBytes) {
      throw new DecoderError('Decompressed frame is too large')
    }

    if (decompressed.length > ratioLimit) {
      throw new DecoderError('Compression ratio is too high')
    }

    if (decompressed.length < opcodeSize) {
      throw new DecoderError('Frame is too short')
    }

    return decompressed
  }

  /**
   * Validates a single Zstd frame structure and reads its declared content size, or null
   * @param bytes compressed frame bytes
   */
  public static contentSize(bytes: Uint8Array): number | null {
    if (
      bytes.length < 5 ||
      bytes[0] !== 0x28 ||
      bytes[1] !== 0xb5 ||
      bytes[2] !== 0x2f ||
      bytes[3] !== 0xfd
    ) {
      return null
    }

    const descriptor = bytes[4] ?? 0
    if ((descriptor & 0x08) !== 0) return null

    const fcsFlag = (descriptor >>> 6) & 0x03
    const singleSegment = (descriptor & 0x20) !== 0
    const contentChecksum = (descriptor & 0x04) !== 0
    const dictFlag = descriptor & 0x03
    const dictBytes = dictFlag === 3 ? 4 : dictFlag
    const offset = 5 + (singleSegment ? 0 : 1) + dictBytes

    let declared: number
    let cursor: number
    if (fcsFlag === 0) {
      if (!singleSegment || offset + 1 > bytes.length) return null

      declared = bytes[offset] ?? 0
      cursor = offset + 1
    } else if (fcsFlag === 1) {
      if (offset + 2 > bytes.length) return null

      declared = ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)) + 256
      cursor = offset + 2
    } else if (fcsFlag === 2) {
      if (offset + 4 > bytes.length) return null

      declared =
        ((bytes[offset] ?? 0) |
          ((bytes[offset + 1] ?? 0) << 8) |
          ((bytes[offset + 2] ?? 0) << 16) |
          ((bytes[offset + 3] ?? 0) << 24)) >>>
        0
      cursor = offset + 4
    } else {
      if (offset + 8 > bytes.length) return null

      const low =
        ((bytes[offset] ?? 0) |
          ((bytes[offset + 1] ?? 0) << 8) |
          ((bytes[offset + 2] ?? 0) << 16) |
          ((bytes[offset + 3] ?? 0) << 24)) >>>
        0
      const high =
        ((bytes[offset + 4] ?? 0) |
          ((bytes[offset + 5] ?? 0) << 8) |
          ((bytes[offset + 6] ?? 0) << 16) |
          ((bytes[offset + 7] ?? 0) << 24)) >>>
        0
      declared = high * 0x100000000 + low
      cursor = offset + 8
    }

    let lastBlock = false
    while (!lastBlock) {
      if (cursor + 3 > bytes.length) return null

      const header =
        (bytes[cursor] ?? 0) |
        ((bytes[cursor + 1] ?? 0) << 8) |
        ((bytes[cursor + 2] ?? 0) << 16)
      cursor += 3
      lastBlock = (header & 1) !== 0
      const blockType = (header >>> 1) & 3
      const blockSize = header >>> 3
      if (blockType === 3) return null

      const payloadSize = blockType === 1 ? 1 : blockSize
      if (cursor + payloadSize > bytes.length) return null

      cursor += payloadSize
    }

    if (contentChecksum) {
      if (cursor + 4 > bytes.length) return null

      cursor += 4
    }

    return cursor === bytes.length ? declared : null
  }
}
