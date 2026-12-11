import {
  ByteBuf,
  DecoderError,
  EncoderError,
  type DecoderOptions,
} from '@netifyjs/netify'

import type { InvalidOptions } from '../../invalid/index.ts'
import { Protocol, type DirectWriter, type Role } from '../../protocol/index.ts'
import { TextCodec } from '../codec/index.ts'
import { TextFrameCodec } from '../frames/index.ts'

/**
 * What ends each packet on a stream
 */
export type Delimiter = 'line' | 'null'

/**
 * How a text protocol cuts its stream
 */
export type TextFraming = {
  /**
   * What ends each packet
   */
  readonly delimiter?: Delimiter

  /**
   * Most bytes a packet takes before its delimiter, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Which end this is, the server by default
   */
  readonly role?: Role

  /**
   * Policy for invalid framed inbound packets
   */
  readonly invalid?: InvalidOptions
}

/**
 * Writes text as UTF-8 into bytes and says how many it took
 */
type Utf8Write = (
  this: Uint8Array,
  text: string,
  offset: number,
  length: number,
) => number

/**
 * Reads UTF-8 bytes from a range of a byte array
 */
type Utf8Slice = (this: Uint8Array, start?: number, end?: number) => string

/**
 * Where Bun keeps its UTF-8 helpers
 */
type Utf8Source = {
  /**
   * Writes text as UTF-8 at an offset
   */
  readonly utf8Write: Utf8Write

  /**
   * Decodes a byte slice as UTF-8
   */
  readonly utf8Slice: Utf8Slice
}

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
   * Bun's native UTF-8 writer, called on plain byte arrays
   */
  protected static readonly utf8Write: Utf8Write = (
    Buffer.prototype as Utf8Source
  ).utf8Write

  /**
   * Bun's native UTF-8 slice reader
   */
  protected static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as Utf8Source
  ).utf8Slice

  /**
   * Shared scratch buffer for decoding short WebSocket text frames
   */
  private static readonly inboundScratch: Uint8Array = new Uint8Array(4096)

  /**
   * Shared scratch buffer for encoding short text packets
   */
  private static readonly outboundScratch: Uint8Array = new Uint8Array(4096)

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
   * The packet that text is for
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
   * The bytes a packet takes on a stream, delimiter included, or null for anything else
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const text = this.formatted(packet)
    if (text === null) return null

    const maxBytes = text.length * 3
    const scratch = TextProtocol.outboundScratch
    if (maxBytes <= scratch.length) {
      const size =
        text.length === 0
          ? 0
          : TextProtocol.utf8Write.call(scratch, text, 0, maxBytes)
      if (size > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      const bytes = new Uint8Array(size + 1)
      if (size > 0) ByteBuf.copyBytes(scratch, 0, bytes, 0, size)
      bytes[size] = this.delimiter
      return bytes
    }

    const size = Buffer.byteLength(text)
    if (size > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    const bytes = new Uint8Array(size + 1)
    if (size > 0) TextProtocol.utf8Write.call(bytes, text, 0, size)
    bytes[size] = this.delimiter
    return bytes
  }

  /**
   * A packet's UTF-8 bytes without its delimiter, or null for anything else
   * @param packet what's being sent
   */
  public encodeBody(packet: unknown): Uint8Array | null {
    const text = this.format(packet)
    if (text === null) return null

    const maxBytes = text.length * 3
    const scratch = TextProtocol.outboundScratch
    if (maxBytes <= scratch.length) {
      const size =
        text.length === 0
          ? 0
          : TextProtocol.utf8Write.call(scratch, text, 0, maxBytes)
      if (size > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      const bytes = new Uint8Array(size)
      if (size > 0) ByteBuf.copyBytes(scratch, 0, bytes, 0, size)
      return bytes
    }

    const size = Buffer.byteLength(text)
    if (size > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    const bytes = new Uint8Array(size)
    if (size > 0) TextProtocol.utf8Write.call(bytes, text, 0, size)
    return bytes
  }

  /**
   * Decodes a UTF-8 byte range into a string
   * @param bytes backing array
   * @param start first byte of the text
   * @param end index just past the text
   */
  public decodeText(bytes: Uint8Array, start: number, end: number): string {
    return TextProtocol.utf8Slice.call(bytes, start, end)
  }

  /**
   * Reads one whole packet from a string, encoding short inputs into scratch bytes
   * @param text the packet without its delimiter
   * @param byteLength known UTF-8 byte length, or -1
   */
  public decodeString(text: string, byteLength: number): object {
    this.clearFailurePolicy()
    if (this.hasFastRead) {
      const scratch = TextProtocol.inboundScratch
      const maxBytes = byteLength >= 0 ? byteLength : text.length * 3
      if (maxBytes <= scratch.length) {
        const written =
          text.length === 0
            ? 0
            : TextProtocol.utf8Write.call(scratch, text, 0, maxBytes)
        const parsed = this.parseBytes(scratch, 0, written)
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

    return this.message(TextProtocol.utf8Slice.call(bytes, start, end))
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

    const written = TextProtocol.utf8Write.call(
      target,
      text,
      offset,
      3 * text.length,
    )
    if (written > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    target[offset + written] = this.delimiter
    return written + 1
  }

  /**
   * A packet's text without its delimiter, or null for anything else
   * @param packet what's being sent
   */
  public text(packet: unknown): string | null {
    const text = this.format(packet)
    if (
      text !== null &&
      text.length * 3 > this.maxFrameLength &&
      Buffer.byteLength(text) > this.maxFrameLength
    ) {
      throw new EncoderError('Packet is too large')
    }

    return text
  }

  /**
   * The next whole packet in the buffer, or null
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
   * Where the next delimiter sits, or -1 for a packet still arriving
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
   * Reads the packet up to a delimiter and moves past it, null for a blank one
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
   * @param text the packet without its delimiter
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
   * @param text the packet without its delimiter
   */
  protected abstract parse(text: string): object

  /**
   * One packet's text, or null for anything else
   * @param packet what's being sent
   */
  protected abstract format(packet: unknown): string | null

  /**
   * Buffering limits for each codec
   */
  private decoderOptions(): DecoderOptions {
    return { maxCumulation: Math.max(1024 * 1024, 2 * this.maxFrameLength + 2) }
  }
}
