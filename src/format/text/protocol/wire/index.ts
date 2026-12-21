import {
  DecoderError,
  Runtime,
  type ByteBuf,
  type DecoderOptions,
  type RuntimeBytes,
} from '@netifyjs/netify'

import { Protocol } from '../../../../protocol/base/index.ts'
import type { DirectWriter } from '../../../../protocol/direct/index.ts'
import { TextCodec } from '../../codec/index.ts'
import { TextFrameCodec } from '../../frames/index.ts'
import { TextWireBytes } from '../bytes/index.ts'
import type { Delimiter } from '../delimiter/index.ts'
import type { TextFraming } from '../framing/index.ts'

/**
 * Text packets cut by a delimiter on streams and sent whole on WebSockets
 * @class
 */
export abstract class TextProtocol extends Protocol {
  /**
   * Largest packet anyone gets by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Cached runtime byte helpers
   */
  protected static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Most bytes a packet takes before its delimiter
   */
  public readonly maxFrameLength: number

  /**
   * Byte that ends each packet
   */
  protected readonly delimiter: number

  /**
   * Text measure made, kept for the write that follows
   */
  private measured: string | null

  /**
   * Packet that measured text belongs to
   */
  private measuredFor: unknown

  /**
   * Whether at least one registered inbound packet has a compiled byte reader
   */
  protected hasFastRead: boolean

  /**
   * @param framing how the stream is cut
   * @param delimiter what ends each packet by default
   */
  protected constructor(framing: TextFraming, delimiter: Delimiter) {
    super(framing.role ?? 'server', framing.invalid)

    const maxFrameLength =
      framing.maxFrameLength ?? TextProtocol.defaultMaxFrameLength
    if (!Number.isInteger(maxFrameLength) || maxFrameLength < 1) {
      throw new Error('Frame length is invalid')
    }

    this.maxFrameLength = maxFrameLength
    this.delimiter = (framing.delimiter ?? delimiter) === 'line' ? 0x0a : 0x00
    this.measured = null
    this.measuredFor = null
    this.hasFastRead = false
  }

  /**
   * A fresh codec for one TCP or TLS connection
   */
  public codec(): TextCodec {
    return new TextCodec(this, this.decoderOptions())
  }

  /**
   * A fresh codec for one WebSocket connection, a packet per text message
   */
  public websocket(): TextFrameCodec {
    return new TextFrameCodec(this, this.decoderOptions())
  }

  /**
   * Bytes a packet takes on a stream with its delimiter, or null
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const text = this.formatted(packet)
    if (text === null) return null

    return TextWireBytes.encodeFrame(text, this.delimiter, this.maxFrameLength)
  }

  /**
   * UTF-8 bytes of a packet without its delimiter, or null
   * @param packet what's being sent
   */
  public encodeBody(packet: unknown): Uint8Array | null {
    const text = this.format(packet)
    if (text === null) return null

    return TextWireBytes.encodeBody(text, this.maxFrameLength)
  }

  /**
   * Decodes a UTF-8 byte range into a string
   * @param bytes backing array
   * @param start first byte of the text
   * @param end index just past the text
   */
  public decodeText(bytes: Uint8Array, start: number, end: number): string {
    return TextProtocol.runtimeBytes.utf8Slice(bytes, start, end)
  }

  /**
   * Reads one whole packet from a string
   * @param text packet without its delimiter
   * @param byteLength known UTF-8 byte length, or -1
   */
  public decodeString(text: string, byteLength: number): object {
    this.clearFailurePolicy()
    if (this.hasFastRead) {
      const written = TextWireBytes.writeScratch(text, byteLength)
      if (written >= 0) {
        const parsed = this.parseBytes(TextWireBytes.inboundScratch, 0, written)
        if (parsed !== null) return parsed
      }
    }

    return this.message(text)
  }

  /**
   * Reads one whole packet straight off UTF-8 bytes without its delimiter
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  public decodeBytes(bytes: Uint8Array, start: number, end: number): object {
    this.clearFailurePolicy()
    if (this.hasFastRead) {
      const fast = this.parseBytes(bytes, start, end)
      if (fast !== null) return fast
    }

    return this.message(TextProtocol.runtimeBytes.utf8Slice(bytes, start, end))
  }

  /**
   * Writes packets straight into the socket's outbound bytes
   */
  public override straight(): DirectWriter {
    return this
  }

  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  public measure(packet: unknown): number {
    const text = this.format(packet)
    if (text === null) return -1

    this.measured = text
    this.measuredFor = packet
    return 3 * text.length + 1
  }

  /**
   * Writes the text measure just made, then the delimiter
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const text = this.formatted(packet)
    if (text === null) return -1

    return TextWireBytes.writeDirect(
      text,
      target,
      offset,
      this.delimiter,
      this.maxFrameLength,
    )
  }

  /**
   * A packet's text without its delimiter, or null
   * @param packet what's being sent
   */
  public text(packet: unknown): string | null {
    const text = this.format(packet)
    if (text !== null) TextWireBytes.checkLength(text, this.maxFrameLength)

    return text
  }

  /**
   * Next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    for (;;) {
      const end = this.find(input, input.readerIndex)
      if (end < 0) return null

      const packet = this.take(input, end)
      if (packet !== null) return packet
    }
  }

  /**
   * Where the next delimiter sits, or -1 for an incomplete packet
   * @param input bytes so far
   * @param from where to start looking
   */
  public find(input: ByteBuf, from: number): number {
    const limit = input.readerIndex + this.maxFrameLength
    const end = input.indexOf(
      this.delimiter,
      from,
      Math.min(input.writerIndex, limit + 1),
    )
    if (end < 0 && input.writerIndex > limit) {
      throw new DecoderError('Frame is too large')
    }

    return end
  }

  /**
   * Reads the packet up to a delimiter and moves past it, or null
   * @param input bytes so far
   * @param end where the delimiter sits
   */
  public take(input: ByteBuf, end: number): object | null {
    this.clearFailurePolicy()
    const size = end - input.readerIndex
    if (size === 0) {
      input.skipBytes(1)
      return null
    }

    const start = input.arrayOffset + input.readerIndex
    const bytes = input.array
    let contentEnd = start + size
    if (this.delimiter === 0x0a && bytes[contentEnd - 1] === 0x0d) {
      if (size === 1) {
        input.skipBytes(2)
        return null
      }

      contentEnd -= 1
    }

    if (this.hasFastRead) {
      const fast = this.parseBytes(bytes, start, contentEnd)
      if (fast !== null) {
        input.skipBytes(size + 1)
        return fast
      }
    }

    const text = input.readString(size)
    input.skipBytes(1)
    if (size === 1 && text === '\r') return null

    return this.message(text)
  }

  /**
   * Reads one packet straight off raw bytes without its delimiter, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  protected parseBytes(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    if (bytes.length === 0 || start >= end) return null

    return null
  }

  /**
   * Reads one whole packet
   * @param text packet without its delimiter
   */
  public message(text: string): object {
    this.clearFailurePolicy()
    try {
      return this.parse(text)
    } catch (cause) {
      if (cause instanceof DecoderError) throw cause
      throw new DecoderError('Packet is invalid', { cause })
    }
  }

  /**
   * A packet's text, reusing what measure made for it
   * @param packet what's being sent
   */
  private formatted(packet: unknown): string | null {
    const measured = this.measured
    const reused = measured !== null && this.measuredFor === packet

    this.measured = null
    this.measuredFor = null
    return reused ? measured : this.format(packet)
  }

  /**
   * Reads one packet's text
   * @param text packet without its delimiter
   */
  protected abstract parse(text: string): object

  /**
   * One packet's text, or null
   * @param packet what's being sent
   */
  protected abstract format(packet: unknown): string | null

  /**
   * Buffering limits for each codec
   */
  private decoderOptions(): DecoderOptions {
    return {
      /**
       * Maximum buffered bytes per connection
       */
      maxCumulation: Math.max(1024 * 1024, 2 * this.maxFrameLength + 2),
    }
  }
}
