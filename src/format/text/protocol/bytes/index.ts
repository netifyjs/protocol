import {
  ByteBuf,
  EncoderError,
  Runtime,
  type RuntimeBytes,
} from '@netifyjs/netify'

/**
 * UTF-8 encoding and scratch-buffer helpers for text wire frames
 * @class
 */
export class TextWireBytes {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Largest inbound scratch buffer kept on the class
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Shared scratch buffer for decoding WebSocket text frames
   */
  public static inboundScratch: Uint8Array = new Uint8Array(4096)

  /**
   * Shared scratch buffer for encoding short text packets
   */
  private static readonly outboundScratch: Uint8Array = new Uint8Array(4096)

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Encodes UTF-8 text followed by its delimiter byte
   * @param text packet text without its delimiter
   * @param delimiter byte appended at the end
   * @param maxFrameLength most bytes permitted before the delimiter
   */
  public static encodeFrame(
    text: string,
    delimiter: number,
    maxFrameLength: number,
  ): Uint8Array {
    const maxBytes = text.length * 3
    const scratch = TextWireBytes.outboundScratch
    if (maxBytes <= scratch.length) {
      const size =
        text.length === 0
          ? 0
          : TextWireBytes.runtimeBytes.utf8Write(scratch, text, 0, maxBytes)
      if (size > maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      if (size + 1 > TextWireBytes.smallCopy && size < scratch.length) {
        scratch[size] = delimiter
        return scratch.slice(0, size + 1)
      }

      const bytes = new Uint8Array(size + 1)
      if (size > 0) ByteBuf.copyBytes(scratch, 0, bytes, 0, size)
      bytes[size] = delimiter
      return bytes
    }

    const size = Buffer.byteLength(text)
    if (size > maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    const bytes = new Uint8Array(size + 1)
    if (size > 0) TextWireBytes.runtimeBytes.utf8Write(bytes, text, 0, size)
    bytes[size] = delimiter
    return bytes
  }

  /**
   * Encodes UTF-8 text without a delimiter byte
   * @param text packet text without its delimiter
   * @param maxFrameLength most bytes permitted
   */
  public static encodeBody(text: string, maxFrameLength: number): Uint8Array {
    const maxBytes = text.length * 3
    const scratch = TextWireBytes.outboundScratch
    if (maxBytes <= scratch.length) {
      const size =
        text.length === 0
          ? 0
          : TextWireBytes.runtimeBytes.utf8Write(scratch, text, 0, maxBytes)
      if (size > maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      if (size > TextWireBytes.smallCopy) return scratch.slice(0, size)

      const bytes = new Uint8Array(size)
      if (size > 0) ByteBuf.copyBytes(scratch, 0, bytes, 0, size)
      return bytes
    }

    const size = Buffer.byteLength(text)
    if (size > maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    const bytes = new Uint8Array(size)
    if (size > 0) TextWireBytes.runtimeBytes.utf8Write(bytes, text, 0, size)
    return bytes
  }

  /**
   * Writes UTF-8 text and its delimiter straight into a reserved target buffer
   * @param text packet text without its delimiter
   * @param target destination buffer
   * @param offset starting byte index in target
   * @param delimiter byte appended at the end
   * @param maxFrameLength most bytes permitted before the delimiter
   */
  public static writeDirect(
    text: string,
    target: Uint8Array,
    offset: number,
    delimiter: number,
    maxFrameLength: number,
  ): number {
    const written = TextWireBytes.runtimeBytes.utf8Write(
      target,
      text,
      offset,
      3 * text.length,
    )
    if (written > maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    target[offset + written] = delimiter
    return written + 1
  }

  /**
   * Throws if the UTF-8 byte length of text exceeds the frame limit
   * @param text packet text without its delimiter
   * @param maxFrameLength most bytes permitted
   */
  public static checkLength(text: string, maxFrameLength: number): void {
    if (
      text.length * 3 > maxFrameLength &&
      Buffer.byteLength(text) > maxFrameLength
    ) {
      throw new EncoderError('Packet is too large')
    }
  }

  /**
   * Encodes short text into inboundScratch and returns bytes written, or -1
   * @param text packet text without its delimiter
   * @param byteLength known UTF-8 byte length, or -1
   */
  public static writeScratch(text: string, byteLength: number): number {
    const maxBytes = byteLength >= 0 ? byteLength : text.length * 3
    if (maxBytes > TextWireBytes.maxScratch) return -1

    let scratch = TextWireBytes.inboundScratch
    if (maxBytes > scratch.length) {
      scratch = new Uint8Array(
        Math.min(
          TextWireBytes.maxScratch,
          Math.max(maxBytes, scratch.length * 2),
        ),
      )
      TextWireBytes.inboundScratch = scratch
    }

    return text.length === 0
      ? 0
      : TextWireBytes.runtimeBytes.utf8Write(scratch, text, 0, maxBytes)
  }
}
