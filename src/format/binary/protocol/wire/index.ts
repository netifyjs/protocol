import {
  DecoderError,
  EncoderError,
  type ByteBuf,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import { BinaryTraits } from '../../../bytes/traits/index.ts'
import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../../../describe/index.ts'
import {
  ControlPackets,
  Kept,
  type ControlPacket,
} from '../../../../control/index.ts'
import type { InvalidOptions } from '../../../../protocol/invalid/index.ts'
import {
  Protocol,
  type DirectBatch,
  type DirectWriter,
  type Role,
} from '../../../../protocol/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { BinaryCodec } from '../../codec/index.ts'
import { BinaryFrameCodec } from '../../frames/index.ts'
import { BinaryShape } from '../../shape/layout/index.ts'
import { PacketWriter } from '../../writer/index.ts'
import { BinaryLayoutCheck } from '../check/index.ts'
import { BinaryCompressedCodec } from '../compressed/index.ts'
import type { CompressionConfig } from '../config/index.ts'
import { WireIntegers } from '../integers/index.ts'
import type { DirectRead } from '../../shape/direct/read/index.ts'
import type { DirectWrite } from '../../shape/direct/write/index.ts'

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

/**
 * One packet registered on a binary protocol
 */
export type BinaryEntry = {
  /**
   * Its number on the wire
   */
  readonly opcode: number

  /**
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Its schema as read and write steps
   */
  readonly shape: BinaryShape<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Direct byte reader for primitive schemas, or null
   */
  readonly fastRead: DirectRead<object> | null

  /**
   * Direct framed byte writer for primitive schemas, or null
   */
  readonly fastWrite: DirectWrite | null

  /**
   * Precomputed framed byte room for fixed-size packets, or -1
   */
  readonly fixedRoom: number
}

/**
 * How a binary protocol lays out its frames
 */
export type BinaryOptions = {
  /**
   * Bytes in the length at the front of each frame
   */
  readonly length: 1 | 2 | 4

  /**
   * Bytes in the opcode after the length
   */
  readonly opcode: 1 | 2

  /**
   * Most bytes a frame holds after its length, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Most undecoded bytes held for a connection, 1 MiB or two frames by default
   */
  readonly maxCumulation?: number

  /**
   * Byte order of the length, the opcode and every number, big by default
   */
  readonly endian?: Endian

  /**
   * Which end this is, the server by default
   */
  readonly role?: Role

  /**
   * Optional threshold Zstd compression settings
   */
  readonly compression?: BinaryCompressionOptions

  /**
   * Policy for invalid framed inbound packets
   */
  readonly invalid?: InvalidOptions
}

/**
 * Length prefixed frames, each an opcode and one packet's fields
 * @class
 */
export class BinaryProtocol extends Protocol implements DirectWriter {
  /**
   * Largest frame anyone gets by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Undecoded bytes a connection can hold by default
   */
  public static readonly defaultMaxCumulation: number = 1024 * 1024

  /**
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Bytes in each frame's length
   */
  private readonly lengthSize: 1 | 2 | 4

  /**
   * Bytes in each frame's opcode
   */
  private readonly opcodeSize: 1 | 2

  /**
   * Most bytes a frame holds after its length
   */
  private readonly maxFrameLength: number

  /**
   * Most undecoded bytes held for a connection
   */
  private readonly maxCumulation: number

  /**
   * Byte order of the length and opcode
   */
  private readonly endian: Endian

  /**
   * Whether the length and opcode are little endian
   */
  private readonly little: boolean

  /**
   * Packets by opcode
   */
  private readonly opcodes: (BinaryEntry | null)[]

  /**
   * Outbound packet classes by opcode
   */
  private readonly writeOpcodes: Map<number, unknown>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, BinaryEntry>

  /**
   * Registered packet metadata in registration order
   */
  private readonly registered: RegisteredPacket[]

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, BinaryShape<unknown>>

  /**
   * Shared by every encode
   */
  private readonly writer: PacketWriter

  /**
   * Reusable scratch buffer for variable-length direct encodes
   */
  private scratch: Uint8Array

  /**
   * Tiny buffer for reading a length prefix split across two chunks
   */
  private readonly splitScratch: Uint8Array

  /**
   * Class of the last packet encoded, or null
   */
  private lastType: unknown

  /**
   * Entry of the last packet encoded, or null
   */
  private lastEntry: BinaryEntry | null

  /**
   * The packet the last measure found, or null
   */
  private measured: BinaryEntry | null

  /**
   * Compressed frame handler, or null
   */
  private readonly compressed: BinaryCompressedCodec | null

  /**
   * @param options how frames are laid out
   * @param maxFrameLength most bytes a frame holds after its length
   * @param compression resolved compression settings, or null
   */
  private constructor(
    options: BinaryOptions,
    maxFrameLength: number,
    compression: CompressionConfig | null,
  ) {
    super(options.role ?? 'server', options.invalid)

    const endian = options.endian ?? 'big'
    const writerLimit =
      compression === null
        ? options.length + maxFrameLength
        : options.length +
          1 +
          Math.max(maxFrameLength, compression.maxDecompressedBytes)

    this.lengthSize = options.length
    this.opcodeSize = options.opcode
    this.maxFrameLength = maxFrameLength
    this.maxCumulation =
      options.maxCumulation ??
      Math.max(
        BinaryProtocol.defaultMaxCumulation,
        2 * (options.length + maxFrameLength),
      )
    this.endian = endian
    this.little = endian === 'little'
    this.opcodes = new Array<BinaryEntry | null>(
      2 ** (8 * options.opcode),
    ).fill(null)
    this.writeOpcodes = new Map<number, unknown>()
    this.types = new Map<unknown, BinaryEntry>()
    this.registered = []
    this.shapes = new Map<unknown, BinaryShape<unknown>>()
    this.writer = new PacketWriter(writerLimit, endian)
    this.scratch = new Uint8Array(
      Math.min(options.length + maxFrameLength, 512),
    )
    this.splitScratch = new Uint8Array(4)
    this.lastType = null
    this.lastEntry = null
    this.measured = null
    this.compressed =
      compression === null
        ? null
        : new BinaryCompressedCodec(
            compression,
            this.lengthSize,
            this.opcodeSize,
            this.maxFrameLength,
            this.little,
            this.opcodes,
            this.writer,
            (error: unknown, invalid: InvalidOptions): void => {
              this.noteFailure(error, invalid)
            },
          )
  }

  /**
   * A protocol with no packets yet
   * @param options how frames are laid out
   */
  public static of(options: BinaryOptions): BinaryProtocol {
    const largest = 2 ** (8 * options.length) - 1
    const maxFrameLength =
      options.maxFrameLength ??
      Math.min(largest, BinaryProtocol.defaultMaxFrameLength)
    const compression = BinaryLayoutCheck.resolveCompression(
      options,
      maxFrameLength,
    )
    const reason = BinaryLayoutCheck.refusal(
      options,
      maxFrameLength,
      largest,
      compression,
    )
    if (reason !== null) throw new Error(reason)

    return new BinaryProtocol(options, maxFrameLength, compression)
  }

  /**
   * Adds a packet under its opcode
   * @param opcode its number on the wire
   * @param type packet class
   * @param sender end that sends it, or null for both
   */
  public add<P extends object>(
    opcode: number,
    type: SchemaType<P>,
    sender: Role | null = null,
  ): this {
    const reads = sender !== this.role
    const writes = sender === null || sender === this.role
    const reason =
      this.clash(opcode, type, reads, writes) ?? BinaryShape.refusal(type)
    if (reason !== null) throw new Error(reason)

    const shape = BinaryShape.of<P>(type, this.shapes, this.endian)
    const most = BinaryTraits.packet(type).most
    let fixedRoom = -1
    if (most !== null) {
      const raw = this.opcodeSize + most
      if (this.compressed === null) {
        fixedRoom = this.lengthSize + raw
      } else if (raw < this.compressed.config.threshold) {
        fixedRoom = this.lengthSize + 1 + raw
      }
    }

    const entry: BinaryEntry = {
      opcode,
      type,
      shape,
      invalid: type.schema.invalid,
      fastRead: reads ? shape.compileFastRead() : null,
      fastWrite: writes
        ? shape.compileFastWrite(
            this.lengthSize,
            this.opcodeSize,
            opcode,
            this.maxFrameLength,
            this.compressed?.config.maxDecompressedBytes ?? null,
          )
        : null,
      fixedRoom,
    }
    if (reads) {
      this.opcodes[opcode] = entry
      this.noteInvalidOverride(entry.invalid)
    }

    if (writes) {
      this.types.set(type, entry)
      this.writeOpcodes.set(opcode, type)
    }

    this.registered.push({ id: opcode, type, sender })

    return this
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public override describe(): ProtocolDescription {
    return SchemaDescriber.describeProtocol('binary', this, this.registered)
  }

  /**
   * Adds the handshake packets under the top three opcodes
   */
  protected override reserve(): void {
    this.addControl(ControlPackets.handshake)
  }

  /**
   * Adds the move and arrive packets under the two opcodes below the handshake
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
   * Adds the RPC envelope packets under the two opcodes below the handoff
   */
  protected override reserveRpc(): void {
    this.addControl(ControlPackets.rpc)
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
  public override websocket(): BinaryFrameCodec {
    return new BinaryFrameCodec(this, this.decoderOptions())
  }

  /**
   * The bytes a packet takes on the wire, or null for anything else
   * @param packet instance being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const room = this.roomFor(entry, packet as object)
    const body = room - this.lengthSize
    const compressed = this.compressed
    const fast = entry.fastWrite
    if (fast !== null && room >= 0) {
      if (compressed?.squeezes(body) === true) {
        if (body <= this.maxFrameLength && !(packet instanceof Kept)) {
          const scratch = this.ensureScratch(room)
          const total = fast(packet as object, scratch, 0)
          return compressed.pack(scratch, total)
        }
      } else if (entry.shape.exact) {
        if (body <= this.maxFrameLength) {
          const bytes = new Uint8Array(room)
          fast(packet as object, bytes, 0)
          return bytes
        }
      } else if (body <= 3 * this.maxFrameLength) {
        const scratch = this.ensureScratch(room)
        const total = fast(packet as object, scratch, 0)
        return BinaryShape.copySlice(scratch, 0, total)
      }
    }

    entry.shape.forget()
    if (compressed !== null) {
      return packet instanceof Kept
        ? compressed.encodePlain(entry, packet)
        : compressed.encode(entry, packet as object)
    }

    return this.fillEntry(entry, packet as object) < 0
      ? null
      : this.writer.copy()
  }

  /**
   * Encodes an inner RPC packet without adding a second compression layer
   * @param packet instance being sent
   */
  public override encodeInner(packet: unknown): Uint8Array | null {
    if (this.compressed === null) return this.encode(packet)

    const entry = this.entryOf(packet)
    if (entry === null) return null

    return this.compressed.encodePlain(entry, packet as object)
  }

  /**
   * Writes packets straight into the socket's outbound bytes
   */
  public override straight(): DirectWriter {
    return this
  }

  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet instance being sent
   */
  public measure(packet: unknown): number {
    const entry = this.entryOf(packet)
    if (entry === null) return -1

    const room = this.roomFor(entry, packet as object)
    if (
      room < 0 ||
      (entry.fixedRoom < 0 &&
        this.compressed?.squeezes(room - this.lengthSize) === true)
    ) {
      entry.shape.forget()
      return -1
    }

    this.measured = entry
    return room
  }

  /**
   * Writes the packet measure just sized straight into room made for it
   * @param packet instance being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const fast = this.measured?.fastWrite ?? null
    if (fast === null) return -1

    this.measured = null
    return fast(packet as object, target, offset)
  }

  /**
   * Finds the packets at the front with a fixed size
   * @param packets instances being sent
   */
  public measureMany(packets: readonly object[]): DirectBatch {
    let count = 0
    let room = 0
    for (const packet of packets) {
      const size = this.entryOf(packet)?.fixedRoom ?? -1
      if (size < 0) break

      count += 1
      room += size
    }

    return { count, room }
  }

  /**
   * Writes measured packets one after another, or -1
   * @param packets instances being sent
   * @param count how many to write
   * @param target where they go
   * @param offset where the first one starts
   */
  public writeMany(
    packets: readonly object[],
    count: number,
    target: Uint8Array,
    offset: number,
  ): number {
    let at = offset
    for (let index = 0; index < count; index++) {
      const packet = packets[index]
      if (packet === undefined) return -1

      const taken = this.entryOf(packet)?.fastWrite?.(packet, target, at) ?? -1
      if (taken < 0) return -1

      at += taken
    }

    return at - offset
  }

  /**
   * Total byte size of the next frame across prefix and incoming, or -1
   * @param prefix leftover bytes from earlier reads
   * @param incoming newly arrived bytes
   */
  public frameLength(prefix: ByteBuf, incoming: ByteBuf): number {
    const prefixLength = prefix.readableBytes
    const total = prefixLength + incoming.readableBytes
    const lengthSize = this.lengthSize
    if (total < lengthSize) return -1

    let size: number
    if (prefixLength >= lengthSize) {
      size = WireIntegers.read(
        prefix.array,
        prefix.arrayOffset + prefix.readerIndex,
        lengthSize,
        this.little,
      )
    } else {
      const scratch = this.splitScratch
      const prefixBytes = prefix.array
      const prefixStart = prefix.arrayOffset + prefix.readerIndex
      const incomingBytes = incoming.array
      const incomingStart = incoming.arrayOffset + incoming.readerIndex
      for (let index = 0; index < lengthSize; index++) {
        scratch[index] =
          index < prefixLength
            ? (prefixBytes[prefixStart + index] ?? 0)
            : (incomingBytes[incomingStart + (index - prefixLength)] ?? 0)
      }

      size = WireIntegers.read(scratch, 0, lengthSize, this.little)
    }

    const minSize = this.compressed === null ? this.opcodeSize : 1
    if (size < minSize || size > this.maxFrameLength) return -1

    const frameLength = lengthSize + size
    return total < frameLength ? -1 : frameLength
  }

  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    if (this.compressed !== null) {
      return this.compressed.decode(input, true)
    }

    const available = input.readableBytes
    const lengthSize = this.lengthSize
    if (available < lengthSize) return null

    const bytes = input.array
    const base = input.arrayOffset
    const readerIndex = input.readerIndex
    const start = base + readerIndex
    let size: number
    if (lengthSize === 1) {
      size = bytes[start] ?? 0
    } else if (lengthSize === 2) {
      const first = bytes[start] ?? 0
      const second = bytes[start + 1] ?? 0
      size = this.little ? first | (second << 8) : (first << 8) | second
    } else {
      const first = bytes[start] ?? 0
      const second = bytes[start + 1] ?? 0
      const third = bytes[start + 2] ?? 0
      const fourth = bytes[start + 3] ?? 0
      size = this.little
        ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
        : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
    }

    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size < this.opcodeSize) throw new DecoderError('Frame is too short')
    if (available < lengthSize + size) return null

    const opcodeOffset = start + lengthSize
    const opcode =
      this.opcodeSize === 1
        ? (bytes[opcodeOffset] ?? 0)
        : this.little
          ? (bytes[opcodeOffset] ?? 0) | ((bytes[opcodeOffset + 1] ?? 0) << 8)
          : ((bytes[opcodeOffset] ?? 0) << 8) | (bytes[opcodeOffset + 1] ?? 0)
    const end = readerIndex + lengthSize + size
    const fast = this.opcodes[opcode]?.fastRead ?? null
    input.readerIndex = end
    if (fast === null) throw new DecoderError('Packet is unknown')

    return fast(bytes, opcodeOffset + this.opcodeSize, base + end)
  }

  /**
   * Decodes one RPC envelope body while rejecting nested compression
   * @param input envelope payload bytes
   */
  public override decodeInner(input: ByteBuf): object | null {
    if (this.compressed === null) return this.decode(input)

    return this.compressed.decode(input, false)
  }

  /**
   * Packet class read from the frame opcode without decoding fields, or null
   * @param bytes encoded wire frame
   */
  public override packetType(bytes: Uint8Array): unknown {
    const start = this.lengthSize
    if (this.compressed !== null) {
      if (bytes.length < start + 1 + this.opcodeSize) return null
      if (bytes[start] !== 0) return null

      const opcode = WireIntegers.read(
        bytes,
        start + 1,
        this.opcodeSize,
        this.little,
      )
      return this.writeOpcodes.get(opcode) ?? this.opcodes[opcode]?.type ?? null
    }

    if (bytes.length < start + this.opcodeSize) return null

    const opcode = WireIntegers.read(bytes, start, this.opcodeSize, this.little)
    return this.writeOpcodes.get(opcode) ?? this.opcodes[opcode]?.type ?? null
  }

  /**
   * Resolves a packet's invalid-packet override from raw framed bytes, or null
   * @param raw offending frame bytes
   * @param framed whether a stream length header precedes the payload
   */
  protected override packetInvalid(
    raw: Uint8Array,
    framed: boolean,
  ): InvalidOptions | null {
    const start = framed ? this.lengthSize : 0
    if (this.compressed !== null) {
      if (raw.length < start + 1 + this.opcodeSize) return null
      if (raw[start] !== 0) return null

      const opcode = WireIntegers.read(
        raw,
        start + 1,
        this.opcodeSize,
        this.little,
      )
      return this.opcodes[opcode]?.invalid ?? null
    }

    if (raw.length < start + this.opcodeSize) return null

    const opcode = WireIntegers.read(raw, start, this.opcodeSize, this.little)
    return this.opcodes[opcode]?.invalid ?? null
  }

  /**
   * Buffering limits for each codec
   */
  private decoderOptions(): DecoderOptions {
    return {
      /**
       * Maximum buffered bytes per connection
       */
      maxCumulation: this.maxCumulation,
    }
  }

  /**
   * Why a packet can't go under an opcode, or null
   * @param opcode its number on the wire
   * @param type packet class
   * @param reads whether this end reads it
   * @param writes whether this end writes it
   */
  private clash(
    opcode: number,
    type: SchemaType<object>,
    reads: boolean,
    writes: boolean,
  ): string | null {
    if (
      !Number.isInteger(opcode) ||
      opcode < 0 ||
      opcode >= this.opcodes.length
    ) {
      return 'Opcode is out of range'
    }

    if (reads && this.opcodes[opcode] !== null) return 'Opcode is taken'
    if (writes && this.types.has(type)) return 'Packet is already added'

    return null
  }

  /**
   * Most bytes a framed packet can take, or -1
   * @param entry packet's compiled metadata
   * @param packet instance to size
   */
  private roomFor(entry: BinaryEntry, packet: object): number {
    if (entry.fixedRoom >= 0) return entry.fixedRoom

    const header =
      this.lengthSize + this.opcodeSize + (this.compressed === null ? 0 : 1)
    const room = header + entry.shape.bound(packet)
    return Number.isFinite(room) ? room : -1
  }

  /**
   * Encodes a packet into the shared writer's own buffer and says how long it is
   * @param entry packet registration
   * @param packet instance being sent
   */
  private fillEntry(entry: BinaryEntry, packet: object): number {
    this.writer.start(this.lengthSize + this.opcodeSize)
    return this.body(entry, packet)
  }

  /**
   * Writes a started packet's fields and header and says how long it is
   * @param entry packet registration
   * @param packet instance being sent
   */
  private body(entry: BinaryEntry, packet: object): number {
    const writer = this.writer
    const lengthSize = this.lengthSize

    entry.shape.write(packet, writer)

    const size = writer.length
    if (size - lengthSize > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    writer.put(0, lengthSize, size - lengthSize)
    writer.put(lengthSize, this.opcodeSize, entry.opcode)
    return size
  }

  /**
   * Scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > BinaryProtocol.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(
        BinaryProtocol.maxScratch,
        Math.max(size, this.scratch.length * 2),
      ),
    )
    return this.scratch
  }

  /**
   * The entry a packet is sent under, or null for anything else
   * @param packet instance being sent
   */
  private entryOf(packet: unknown): BinaryEntry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastEntry

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastEntry = entry
    return entry
  }

  /**
   * Adds packets the library sends for itself
   * @param packets which ones
   */
  private addControl(packets: readonly ControlPacket[]): void {
    const top = 2 ** (8 * this.opcodeSize) - 1
    for (const packet of packets) {
      this.add<object>(top - packet.below, packet.type, packet.sender)
    }
  }
}
