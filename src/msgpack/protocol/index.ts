import {
  DecoderError,
  EncoderError,
  type ByteBuf,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import { BinaryCodec } from '../../binary/codec/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import { Protocol, type DirectWriter, type Role } from '../../protocol/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { TreeShape, type TreeStyle } from '../../tree/index.ts'
import { MessagePackFrameCodec } from '../frames/index.ts'
import { MessagePackReader } from '../reader/index.ts'
import { MessagePackWriter } from '../writer/index.ts'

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
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>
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
   * Key naming each packet's type
   */
  private readonly key: string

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
   * What the last measure encoded, a view into the writer
   */
  private staged: Uint8Array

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

    this.maxFrameLength = maxFrameLength
    this.lengthSize = options.length ?? 4
    this.endian = options.endian ?? 'big'
    this.key = key
    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.reader = new MessagePackReader()
    this.writer = new MessagePackWriter()
    this.staged = new Uint8Array(0)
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
      shape: TreeShape.of<P>(type, MessagePackProtocol.style, this.shapes),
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
    const size = this.measure(packet)
    if (size < 0) return null

    const bytes = new Uint8Array(size)
    this.write(packet, bytes, 0)
    return bytes
  }

  /**
   * A packet's MessagePack without its length, or null for anything else
   * @param packet what's being sent
   */
  public message(packet: unknown): Uint8Array | null {
    return this.fill(packet) ? this.staged.slice() : null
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
    return this.fill(packet) ? this.lengthSize + this.staged.length : -1
  }

  /**
   * Copies the packet measure just encoded into room made for it
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const body = this.staged
    const lengthSize = this.lengthSize
    const little = this.endian === 'little'
    const size = body.length

    for (let index = 0; index < lengthSize; index++) {
      const shift = 8 * (little ? index : lengthSize - 1 - index)
      target[offset + index] = (size >>> shift) & 0xff
    }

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
    return this.read(input.array.subarray(from, from + size))
  }

  /**
   * Reads one whole packet's MessagePack
   * @param bytes the packet without its length
   */
  public read(bytes: Uint8Array): object {
    const raw = this.reader.read(bytes)
    if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

    const name = raw[this.key]
    const entry = typeof name === 'string' ? this.names.get(name) : undefined
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    return entry.shape.read(raw, this.key)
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
   * Encodes a packet into the encoder's own bytes, false for anything else
   * @param packet what's being sent
   */
  private fill(packet: unknown): boolean {
    if (typeof packet !== 'object' || packet === null) return false

    const entry = this.types.get(packet.constructor)
    if (entry === undefined) return false

    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, target)

    const body = this.writer.write(target)
    if (body.length > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    this.staged = body
    return true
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
