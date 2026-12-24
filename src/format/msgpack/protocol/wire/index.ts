import { DecoderError, type ByteBuf, type Endian } from '@netifyjs/netify'

import { BinaryCodec } from '../../../binary/codec/index.ts'
import type { ProtocolDescription } from '../../../../describe/index.ts'
import type { InvalidOptions } from '../../../../protocol/invalid/index.ts'
import {
  Protocol,
  type DirectWriter,
  type Role,
} from '../../../../protocol/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { TreeShape, type UnknownFields } from '../../../tree/index.ts'
import { MessagePackFrameCodec } from '../../frames/index.ts'
import { MessagePackReader } from '../../reader/index.ts'
import { MessagePackEncoder } from '../encoder/index.ts'
import { MessagePackFraming } from '../framing/index.ts'
import { MessagePackHeader } from '../header/index.ts'
import { MessagePackRegistry } from '../registry/index.ts'
import {
  ControlPackets,
  type ControlPacket,
} from '../../../../control/index.ts'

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

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields

  /**
   * Policy for invalid framed inbound packets
   */
  readonly invalid?: InvalidOptions
}

/**
 * MessagePack maps tagged with their packet's name, length prefixed on streams
 * @class
 */
export class MessagePackProtocol extends Protocol implements DirectWriter {
  /**
   * Largest packet anyone gets by default
   */
  public static readonly defaultMaxFrameLength: number =
    MessagePackFraming.defaultMaxFrameLength

  /**
   * Most bytes a packet takes
   */
  public readonly maxFrameLength: number

  /**
   * Bytes in each packet's length on a stream
   */
  public readonly lengthSize: 1 | 2 | 4

  /**
   * Stream framing and scratch buffer helper
   */
  private readonly framing: MessagePackFraming

  /**
   * Wire header inspector and fast-path decoder
   */
  private readonly header: MessagePackHeader

  /**
   * Registered packets and schema table
   */
  private readonly registry: MessagePackRegistry

  /**
   * Outbound encoder and direct-write stager
   */
  private readonly encoder: MessagePackEncoder

  /**
   * Reads every connection's packets, refusing extensions
   */
  private readonly reader: MessagePackReader

  /**
   * @param options framing and tag
   * @param key key naming each packet's type
   * @param maxFrameLength most bytes a packet takes
   * @param unknownFields policy for undeclared fields
   */
  private constructor(
    options: MessagePackOptions,
    key: string,
    maxFrameLength: number,
    unknownFields: UnknownFields,
  ) {
    super(options.role ?? 'server', options.invalid)

    const lengthSize = options.length ?? 4
    const endian = options.endian ?? 'big'

    this.maxFrameLength = maxFrameLength
    this.lengthSize = lengthSize
    this.framing = new MessagePackFraming(lengthSize, endian, maxFrameLength)
    this.registry = new MessagePackRegistry(this.role, key, unknownFields)
    this.header = new MessagePackHeader(key, this.registry.keyBytes)
    this.encoder = new MessagePackEncoder(key, this.framing)
    this.reader = new MessagePackReader()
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
    const unknownFields = options.unknownFields ?? 'reject'

    const reason = MessagePackFraming.refusal(
      length,
      maxFrameLength,
      largest,
      key,
      unknownFields,
    )
    if (reason !== null) throw new Error(reason)

    return new MessagePackProtocol(options, key, maxFrameLength, unknownFields)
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
    const entry = this.registry.add<P>(name, type, sender)
    if (sender !== this.role) {
      this.header.register(entry)
      this.noteInvalidOverride(entry.invalid)
    }

    return this
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public override describe(): ProtocolDescription {
    return this.registry.describe(this)
  }

  /**
   * Adds the handshake packets under names of their own
   */
  protected override reserve(): void {
    this.addControl(ControlPackets.handshake)
  }

  /**
   * Adds the move and arrive packets under names of their own
   */
  protected override reserveMoves(): void {
    this.addControl(ControlPackets.moves)
  }

  /**
   * Registers the packets that bring sessions back
   */
  protected override reserveResume(): void {
    this.addControl(ControlPackets.resumes)
  }

  /**
   * Registers the packets that carry entities
   */
  protected override reserveSync(): void {
    this.addControl(ControlPackets.syncs)
  }

  /**
   * Most bytes a packet takes
   */
  public override get largestFrame(): number {
    return this.maxFrameLength
  }

  /**
   * Adds the RPC envelope packets under names of their own
   */
  protected override reserveRpc(): void {
    this.addControl(ControlPackets.rpc)
  }

  /**
   * A fresh codec for one TCP or TLS connection
   */
  public codec(): BinaryCodec {
    return new BinaryCodec(this, this.framing.decoderOptions())
  }

  /**
   * A fresh codec for one WebSocket connection, a packet per binary message
   */
  public override websocket(): MessagePackFrameCodec {
    return new MessagePackFrameCodec(this, this.framing.decoderOptions())
  }

  /**
   * The bytes a packet takes on a stream, length included, or null for anything else
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const entry = this.registry.entryOf(packet)
    if (entry === null) return null

    return this.encoder.encode(entry, packet as object)
  }

  /**
   * A packet's MessagePack without its length, or null for anything else
   * @param packet what's being sent
   */
  public message(packet: unknown): Uint8Array | null {
    const entry = this.registry.entryOf(packet)
    if (entry === null) return null

    return this.encoder.message(entry, packet as object)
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
    const entry = this.registry.entryOf(packet)
    if (entry === null) return -1

    return this.encoder.measure(entry, packet as object)
  }

  /**
   * Copies the packet measure just encoded into room made for it
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    return this.encoder.write(packet, target, offset)
  }

  /**
   * Total byte size of the next frame across prefix and incoming, or -1
   * @param prefix leftover bytes from earlier reads
   * @param incoming newly arrived bytes
   */
  public frameLength(prefix: ByteBuf, incoming: ByteBuf): number {
    return this.framing.frameLength(prefix, incoming)
  }

  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    const available = input.readableBytes
    const lengthSize = this.lengthSize
    if (available < lengthSize) return null

    const bytes = input.array
    const readerIndex = input.readerIndex
    const start = input.arrayOffset + readerIndex
    const size = this.framing.readLength(bytes, start)

    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size === 0) throw new DecoderError('Frame is too short')
    if (available < lengthSize + size) return null

    const from = start + lengthSize
    input.readerIndex = readerIndex + lengthSize + size
    return this.readRange(bytes, from, from + size)
  }

  /**
   * Packet class read from the leading MessagePack type entry, or null
   * @param bytes encoded wire frame
   */
  public override packetType(bytes: Uint8Array): unknown {
    const name = this.header.packetName(bytes, this.lengthSize, bytes.length)
    if (name === null) return null

    return this.registry.typeForName(name)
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
  public readRange(bytes: Uint8Array, start: number, end: number): object {
    const fast = this.header.tryFastRead(bytes, start, end, this.registry.names)
    if (fast !== null) return fast

    const raw = this.reader.readRange(bytes, start, end)
    if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

    const name = raw[this.registry.key]
    const entry =
      typeof name === 'string' ? this.registry.readEntry(name) : undefined
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    if (entry.invalid !== null) {
      try {
        return entry.shape.readPlain(raw, this.registry.key)
      } catch (error) {
        this.noteFailure(error, entry.invalid)
        throw error
      }
    }

    return entry.shape.readPlain(raw, this.registry.key)
  }

  /**
   * Resolves a packet's invalid-packet override from raw MessagePack bytes, or null
   * @param raw offending frame bytes
   * @param framed whether a stream length header precedes the payload
   */
  protected override packetInvalid(
    raw: Uint8Array,
    framed: boolean,
  ): InvalidOptions | null {
    const start = framed ? this.lengthSize : 0
    if (raw.length <= start) return null

    try {
      const value = this.reader.readRange(raw, start, raw.length)
      if (!TreeShape.plain(value)) return null

      const name = value[this.registry.key]
      if (typeof name !== 'string') return null

      return this.registry.readEntry(name)?.invalid ?? null
    } catch {
      return null
    }
  }

  /**
   * Adds packets the library sends for itself
   * @param packets which ones
   */
  private addControl(packets: readonly ControlPacket[]): void {
    for (const packet of packets) {
      this.add<object>(packet.name, packet.type, packet.sender)
    }
  }
}
