import {
  DecoderError,
  EncoderError,
  type ByteBuf,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import { BinaryCodec } from '../../binary/codec/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import { Protocol, type DirectWriter, type Role } from '../../protocol/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { TreeShape, type TreeStyle } from '../../tree/index.ts'
import { MessagePackFrameCodec } from '../frames/index.ts'
import { MessagePackReader } from '../reader/index.ts'
import { MessagePackShape } from '../shape/index.ts'
import { MessagePackWriter } from '../writer/index.ts'

/**
 * Bun's native UTF-8 decoder on a byte range
 */
type Utf8Slice = (this: Uint8Array, start: number, end: number) => string

/**
 * Where Bun keeps its native UTF-8 decoder
 */
type Utf8Source = {
  /**
   * Decodes a byte range
   */
  readonly utf8Slice: Utf8Slice
}

/**
 * How a MessagePack protocol frames and tags its packets
 */
export type MessagePackOptions = {
  /**
   * Bytes in the length at the front of each packet on a stream, 4 by default
   */
  readonly length?: 1 | 2 | 4

  /**
   * Most bytes a packet takes, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Byte order of the length, big by default
   */
  readonly endian?: Endian

  /**
   * Key naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Which end this is, the server by default
   */
  readonly role?: Role
}

/**
 * One packet the protocol knows
 */
type Entry = {
  /**
   * Its name on the wire
   */
  readonly name: string

  /**
   * Its name pre-encoded as a MessagePack fixstr, or null
   */
  readonly nameBytes: Uint8Array | null

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Compiled direct MessagePack codec, or null
   */
  readonly fast: MessagePackShape<object> | null
}

/**
 * MessagePack maps tagged with their packet's name, length prefixed on streams
 * @class
 */
export class MessagePackProtocol extends Protocol implements DirectWriter {
  /**
   * Largest packet anyone gets by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Decodes UTF-8 straight from any Uint8Array
   */
  private static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Slice

  /**
   * 64 bit numbers as bigints and bytes as bytes
   */
  private static readonly style: TreeStyle = {
    text: false,
    bigints: true,
    bytes: true,
  }

  /**
   * Most bytes a packet takes
   */
  public readonly maxFrameLength: number

  /**
   * Bytes in each packet's length on a stream
   */
  public readonly lengthSize: 1 | 2 | 4

  /**
   * Byte order of the length
   */
  private readonly endian: Endian

  /**
   * Whether the length is little endian
   */
  private readonly little: boolean

  /**
   * Key naming each packet's type
   */
  private readonly key: string

  /**
   * Key pre-encoded as a MessagePack fixstr, or null
   */
  private readonly keyBytes: Uint8Array | null

  /**
   * Packets by name
   */
  private readonly names: Map<string, Entry>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Reads every connection's packets, refusing extensions
   */
  private readonly reader: MessagePackReader

  /**
   * Writes every packet
   */
  private readonly writer: MessagePackWriter

  /**
   * Reusable buffer for standalone direct encodes
   */
  private scratch: Uint8Array

  /**
   * What the last measure encoded on the fallback path, a view into the writer
   */
  private staged: Uint8Array

  /**
   * Entry found by the last direct measure, or null
   */
  private measuredEntry: Entry | null

  /**
   * Whether the last measure used the direct path
   */
  private measuredFast: boolean

  /**
   * Last packet class encoded, or null
   */
  private lastType: unknown

  /**
   * Entry for the last packet class encoded, or null
   */
  private lastTyped: Entry | null

  /**
   * Pre-encoded name bytes of the last packet decoded on the fast path, or null
   */
  private lastNameBytes: Uint8Array | null

  /**
   * Entry for the last packet decoded on the fast path, or null
   */
  private lastNamed: Entry | null

  /**
   * @param options framing and tag
   * @param key key naming each packet's type
   * @param maxFrameLength most bytes a packet takes
   */
  private constructor(
    options: MessagePackOptions,
    key: string,
    maxFrameLength: number,
  ) {
    super(options.role ?? 'server')

    const endian = options.endian ?? 'big'

    this.maxFrameLength = maxFrameLength
    this.lengthSize = options.length ?? 4
    this.endian = endian
    this.little = endian === 'little'
    this.key = key
    this.keyBytes = MessagePackShape.encodeKey(key)
    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.reader = new MessagePackReader()
    this.writer = new MessagePackWriter()
    this.scratch = new Uint8Array(2048)
    this.staged = new Uint8Array(0)
    this.measuredEntry = null
    this.measuredFast = false
    this.lastType = null
    this.lastTyped = null
    this.lastNameBytes = null
    this.lastNamed = null
  }

  /**
   * A protocol with no packets yet
   * @param options framing and tag
   */
  public static of(options: MessagePackOptions = {}): MessagePackProtocol {
    const length = options.length ?? 4
    const largest = 2 ** (8 * length) - 1
    const maxFrameLength =
      options.maxFrameLength ??
      Math.min(largest, MessagePackProtocol.defaultMaxFrameLength)
    const key = options.key ?? 'type'

    const reason = MessagePackProtocol.refusal(
      length,
      maxFrameLength,
      largest,
      key,
    )
    if (reason !== null) throw new Error(reason)

    return new MessagePackProtocol(options, key, maxFrameLength)
  }

  /**
   * Adds a packet under its name
   * @param name its tag on the wire
   * @param type the packet class
   * @param sender the end that sends it, or null for both
   */
  public add<P extends object>(
    name: string,
    type: SchemaType<P>,
    sender: Role | null = null,
  ): this {
    const reads = sender !== this.role
    const writes = sender === null || sender === this.role
    const reason = this.clash(name, type, reads, writes)
    if (reason !== null) throw new Error(reason)

    const entry: Entry = {
      name,
      nameBytes: MessagePackShape.encodeKey(name),
      shape: TreeShape.of<P>(type, MessagePackProtocol.style, this.shapes),
      fast: MessagePackShape.of<P>(this.key, name, type),
    }
    if (reads) this.names.set(name, entry)
    if (writes) this.types.set(type, entry)

    return this
  }

  /**
   * Adds the handshake packets under names of their own
   */
  protected override reserve(): void {
    this.add<Hello>('_hello', Hello, 'client')
      .add<Welcome>('_welcome', Welcome, 'server')
      .add<Refused>('_refused', Refused, 'server')
  }

  /**
   * Adds the move and arrive packets under names of their own
   */
  protected override reserveMoves(): void {
    this.add<Move>('_move', Move, 'server').add<Arrive>(
      '_arrive',
      Arrive,
      'client',
    )
  }

  /**
   * A fresh codec for one TCP or TLS connection
   */
  public codec(): BinaryCodec {
    return new BinaryCodec(this, this.decoderOptions())
  }

  /**
   * A fresh codec for one WebSocket connection, a packet per binary message
   */
  public websocket(): MessagePackFrameCodec {
    return new MessagePackFrameCodec(this, this.decoderOptions())
  }

  /**
   * The bytes a packet takes on a stream, length included, or null for anything else
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const fast = entry.fast
    if (fast !== null) {
      const lengthSize = this.lengthSize
      const scratch = this.ensureScratch(
        lengthSize + fast.bound(packet as object),
      )
      const size = fast.write(packet as object, scratch, lengthSize)
      if (size > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      this.putLength(scratch, 0, size)
      return MessagePackShape.copySlice(scratch, 0, lengthSize + size)
    }

    this.fillEntry(entry, packet as object)
    const body = this.staged
    const bytes = new Uint8Array(this.lengthSize + body.length)
    this.putLength(bytes, 0, body.length)
    bytes.set(body, this.lengthSize)
    return bytes
  }

  /**
   * A packet's MessagePack without its length, or null for anything else
   * @param packet what's being sent
   */
  public message(packet: unknown): Uint8Array | null {
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const fast = entry.fast
    if (fast !== null) {
      const scratch = this.ensureScratch(fast.bound(packet as object))
      const size = fast.write(packet as object, scratch, 0)
      if (size > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      return MessagePackShape.copySlice(scratch, 0, size)
    }

    this.fillEntry(entry, packet as object)
    return this.staged.slice()
  }

  /**
   * Writes packets straight into the socket's outbound bytes
   */
  public override straight(): DirectWriter {
    return this
  }

  /**
   * Encodes a packet and says how many bytes it takes with its length, or -1
   * @param packet what's being sent
   */
  public measure(packet: unknown): number {
    const entry = this.entryOf(packet)
    if (entry === null) return -1

    if (entry.fast !== null) {
      this.measuredEntry = entry
      this.measuredFast = true
      return this.lengthSize + entry.fast.bound(packet as object)
    }

    this.measuredEntry = null
    this.measuredFast = false
    this.fillEntry(entry, packet as object)
    return this.lengthSize + this.staged.length
  }

  /**
   * Copies the packet measure just encoded into room made for it
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const lengthSize = this.lengthSize
    if (this.measuredFast && this.measuredEntry !== null) {
      const fast = this.measuredEntry.fast
      this.measuredEntry = null
      this.measuredFast = false
      if (fast === null) return -1

      const size = fast.write(packet as object, target, offset + lengthSize)
      if (size > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      this.putLength(target, offset, size)
      return lengthSize + size
    }

    const body = this.staged
    const size = body.length
    this.putLength(target, offset, size)
    target.set(body, offset + lengthSize)
    return lengthSize + size
  }

  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    const lengthSize = this.lengthSize
    if (input.readableBytes < lengthSize) return null

    const start = input.readerIndex
    const size = this.peek(input, start)
    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size === 0) throw new DecoderError('Frame is too short')
    if (input.readableBytes < lengthSize + size) return null

    const from = input.arrayOffset + start + lengthSize
    input.skipBytes(lengthSize + size)
    return this.readRange(input.array, from, from + size)
  }

  /**
   * Reads one whole packet's MessagePack
   * @param bytes the packet without its length
   */
  public read(bytes: Uint8Array): object {
    return this.readRange(bytes, 0, bytes.length)
  }

  /**
   * Reads one whole packet's MessagePack from a byte range
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  private readRange(bytes: Uint8Array, start: number, end: number): object {
    const fast = this.tryFastRead(bytes, start, end)
    if (fast !== null) return fast

    const raw = this.reader.readRange(bytes, start, end)
    if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

    const name = raw[this.key]
    const entry = typeof name === 'string' ? this.names.get(name) : undefined
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    return entry.shape.readPlain(raw, this.key)
  }

  /**
   * Decodes a standard-order fixmap into a packet, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  private tryFastRead(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    const keyBytes = this.keyBytes
    if (keyBytes === null || start >= end) return null

    const head = bytes[start] ?? 0
    if (head < 0x81 || head > 0x8f) return null

    const count = head & 0x0f
    const keyLength = keyBytes.length
    let at = start + 1
    if (at + keyLength > end) return null

    for (let index = 0; index < keyLength; index++) {
      if (bytes[at + index] !== keyBytes[index]) return null
    }

    at += keyLength
    if (at >= end) return null

    const lastBytes = this.lastNameBytes
    let entry: Entry | null
    if (
      lastBytes !== null &&
      at + lastBytes.length <= end &&
      MessagePackProtocol.matches(bytes, at, lastBytes)
    ) {
      entry = this.lastNamed
      at += lastBytes.length
    } else {
      const nameHead = bytes[at] ?? 0
      if ((nameHead & 0xe0) !== 0xa0) return null

      const nameLength = nameHead & 0x1f
      const nameEnd = at + 1 + nameLength
      if (nameEnd > end) return null

      const name = MessagePackProtocol.utf8Slice.call(bytes, at + 1, nameEnd)
      entry = this.names.get(name) ?? null
      const nameBytes = entry?.nameBytes ?? null
      if (entry !== null && nameBytes !== null) {
        this.lastNameBytes = nameBytes
        this.lastNamed = entry
      }

      at = nameEnd
    }

    const fast = entry?.fast ?? null
    if (fast?.entries !== count) return null

    return fast.read(bytes, at, end)
  }

  /**
   * Whether bytes at an offset equal a constant array
   * @param bytes backing array
   * @param at starting offset
   * @param expected bytes to match
   */
  private static matches(
    bytes: Uint8Array,
    at: number,
    expected: Uint8Array,
  ): boolean {
    for (let index = 0; index < expected.length; index++) {
      if (bytes[at + index] !== expected[index]) return false
    }

    return true
  }

  /**
   * Writes the frame length prefix at an offset
   * @param target destination array
   * @param offset first byte of the length
   * @param size body length in bytes
   */
  private putLength(target: Uint8Array, offset: number, size: number): void {
    const lengthSize = this.lengthSize
    if (lengthSize === 1) {
      target[offset] = size
      return
    }

    if (lengthSize === 2) {
      if (this.little) {
        target[offset] = size
        target[offset + 1] = size >>> 8
      } else {
        target[offset] = size >>> 8
        target[offset + 1] = size
      }

      return
    }

    if (this.little) {
      target[offset] = size
      target[offset + 1] = size >>> 8
      target[offset + 2] = size >>> 16
      target[offset + 3] = size >>> 24
      return
    }

    target[offset] = size >>> 24
    target[offset + 1] = size >>> 16
    target[offset + 2] = size >>> 8
    target[offset + 3] = size
  }

  /**
   * Reusable scratch buffer large enough for a direct encode
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch

    this.scratch = new Uint8Array(Math.max(size, this.scratch.length * 2))
    return this.scratch
  }

  /**
   * Entry a packet is sent under, or null
   * @param packet what's being sent
   */
  private entryOf(packet: unknown): Entry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastTyped

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastTyped = entry
    return entry
  }

  /**
   * Why a layout can't be used, or null
   * @param length bytes in each packet's length
   * @param maxFrameLength the packet limit it would get
   * @param largest the biggest length its length field holds
   * @param key key naming each packet's type
   */
  private static refusal(
    length: number,
    maxFrameLength: number,
    largest: number,
    key: string,
  ): string | null {
    if (![1, 2, 4].includes(length)) return 'Length size is invalid'
    if (
      !Number.isInteger(maxFrameLength) ||
      maxFrameLength < 1 ||
      maxFrameLength > largest
    ) {
      return 'Frame length is invalid'
    }

    if (key.length === 0 || key === '__proto__') return 'Key is invalid'
    return null
  }

  /**
   * Encodes a packet into the encoder's own bytes
   * @param entry the packet's registration
   * @param packet what's being sent
   */
  private fillEntry(entry: Entry, packet: object): void {
    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, target)

    const body = this.writer.write(target)
    if (body.length > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    this.staged = body
  }

  /**
   * Buffering limits for each codec
   */
  private decoderOptions(): DecoderOptions {
    return {
      maxCumulation: Math.max(
        1024 * 1024,
        2 * (this.lengthSize + this.maxFrameLength),
      ),
    }
  }

  /**
   * Why a packet can't go under a name, or null
   * @param name its tag on the wire
   * @param type the packet class
   * @param reads whether this end reads it
   * @param writes whether this end writes it
   */
  private clash(
    name: string,
    type: SchemaType<object>,
    reads: boolean,
    writes: boolean,
  ): string | null {
    if (name.length === 0) return 'Name is invalid'
    if (reads && this.names.has(name)) return 'Name is taken'
    if (writes && this.types.has(type)) return 'Packet is already added'

    const key = this.key
    const fields = type.schema.entries
    if (fields.some((entry: { name: string }): boolean => entry.name === key)) {
      return 'Field name is taken'
    }

    return null
  }

  /**
   * Reads a packet's length without moving past it
   * @param input bytes so far
   * @param at where the length starts
   */
  private peek(input: ByteBuf, at: number): number {
    if (this.lengthSize === 1) return input.getUint8(at)
    if (this.lengthSize === 2) return input.getUint16(at, this.endian)
    return input.getUint32(at, this.endian)
  }
}
