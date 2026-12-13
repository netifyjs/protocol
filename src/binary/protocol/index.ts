import { zstdDecompressSync } from 'node:zlib'

import {
  ByteBuf,
  DecoderError,
  EncoderError,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../describe/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { InvalidOptions } from '../../invalid/index.ts'
import { Protocol, type DirectWriter, type Role } from '../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../rpc/packets/index.ts'
import { BinaryCodec } from '../codec/index.ts'
import { BinaryFrameCodec } from '../frames/index.ts'
import {
  BinaryShape,
  type DirectRead,
  type DirectWrite,
} from '../shape/index.ts'
import { PacketReader } from '../reader/index.ts'
import { PacketWriter } from '../writer/index.ts'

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
 * Resolved compression parameters kept on the protocol
 */
type CompressionConfig = {
  /**
   * Minimum payload size in bytes to compress
   */
  readonly threshold: number

  /**
   * Largest decompressed payload allowed in bytes
   */
  readonly maxDecompressedBytes: number

  /**
   * Maximum decompressed-to-compressed ratio allowed
   */
  readonly maxCompressionRatio: number

  /**
   * Optional Zstd compression level
   */
  readonly level: number | undefined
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
 * One packet the protocol knows
 */
type Entry = {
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
  private readonly opcodes: (Entry | null)[]

  /**
   * Outbound packet classes by opcode
   */
  private readonly writeOpcodes: Map<number, unknown>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * Registered packet metadata in registration order
   */
  private readonly registered: RegisteredPacket[]

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, BinaryShape<unknown>>

  /**
   * Shared by every connection's decode
   */
  private readonly reader: PacketReader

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
  private lastEntry: Entry | null

  /**
   * The packet the last measure found, or null
   */
  private measured: Entry | null

  /**
   * Room the last measure asked for
   */
  private room: number

  /**
   * Resolved threshold Zstd compression settings, or null
   */
  private readonly compression: CompressionConfig | null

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
    this.opcodes = new Array<Entry | null>(2 ** (8 * options.opcode)).fill(null)
    this.writeOpcodes = new Map<number, unknown>()
    this.types = new Map<unknown, Entry>()
    this.registered = []
    this.shapes = new Map<unknown, BinaryShape<unknown>>()
    this.reader = new PacketReader(endian)
    this.writer = new PacketWriter(writerLimit, endian)
    this.scratch = new Uint8Array(
      Math.min(options.length + maxFrameLength, 512),
    )
    this.splitScratch = new Uint8Array(4)
    this.lastType = null
    this.lastEntry = null
    this.measured = null
    this.room = 0
    this.compression = compression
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
    const compression: CompressionConfig | null =
      options.compression === undefined
        ? null
        : {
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

    const reason = BinaryProtocol.refusal(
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
   * @param type the packet class
   * @param sender the end that sends it, or null for both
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

    const shape = BinaryShape.of<P>(type, this.shapes)
    const entry: Entry = {
      opcode,
      type,
      shape,
      invalid: type.schema.invalid,
      fastRead: reads ? shape.compileFastRead(this.endian) : null,
      fastWrite: writes
        ? shape.compileFastWrite(
            this.endian,
            this.lengthSize,
            this.opcodeSize,
            opcode,
            this.maxFrameLength,
            this.compression?.maxDecompressedBytes ?? null,
          )
        : null,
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
    return SchemaDescriber.describeProtocol(
      'binary',
      this.role,
      this.maxFrameLength,
      this.handshake !== null,
      this.handoff !== null,
      this.calls !== null,
      this.registered,
    )
  }

  /**
   * Adds the handshake packets under the top three opcodes
   */
  protected override reserve(): void {
    const top = 2 ** (8 * this.opcodeSize) - 1

    this.add<Hello>(top - 2, Hello, 'client')
      .add<Welcome>(top - 1, Welcome, 'server')
      .add<Refused>(top, Refused, 'server')
  }

  /**
   * Adds the move and arrive packets under the two opcodes below the handshake
   */
  protected override reserveMoves(): void {
    const top = 2 ** (8 * this.opcodeSize) - 1

    this.add<Move>(top - 4, Move, 'server').add<Arrive>(
      top - 3,
      Arrive,
      'client',
    )
  }

  /**
   * Adds the RPC envelope packets under the two opcodes below the handoff
   */
  protected override reserveRpc(): void {
    const top = 2 ** (8 * this.opcodeSize) - 1

    this.add<RpcRequest>(top - 6, RpcRequest).add<RpcReply>(top - 5, RpcReply)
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
  public websocket(): BinaryFrameCodec {
    return new BinaryFrameCodec(this, this.decoderOptions())
  }

  /**
   * The bytes a packet takes on the wire, or null for anything else
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const compression = this.compression
    if (compression !== null) {
      const fast = entry.fastWrite
      if (fast !== null) {
        const rawBound = this.opcodeSize + entry.shape.bound(packet as object)
        if (Number.isFinite(rawBound) && rawBound < compression.threshold) {
          const room = this.lengthSize + 1 + rawBound
          if (entry.shape.exact) {
            if (
              rawBound <= compression.maxDecompressedBytes &&
              1 + rawBound <= this.maxFrameLength
            ) {
              const bytes = new Uint8Array(room)
              fast(packet as object, bytes, 0)
              return bytes
            }
          } else if (room <= this.lengthSize + this.maxFrameLength) {
            const scratch = this.ensureScratch(room)
            const total = fast(packet as object, scratch, 0)
            return BinaryShape.copySlice(scratch, 0, total)
          }
        }
      }

      return this.encodeCompressed(entry, packet as object, compression)
    }

    const fast = entry.fastWrite
    if (fast !== null) {
      const room =
        this.lengthSize + this.opcodeSize + entry.shape.bound(packet as object)
      if (Number.isFinite(room)) {
        if (entry.shape.exact) {
          if (room - this.lengthSize <= this.maxFrameLength) {
            const bytes = new Uint8Array(room)
            fast(packet as object, bytes, 0)
            return bytes
          }
        } else if (room <= this.lengthSize + this.maxFrameLength) {
          const scratch = this.ensureScratch(room)
          const total = fast(packet as object, scratch, 0)
          return BinaryShape.copySlice(scratch, 0, total)
        }
      }
    }

    return this.fillEntry(entry, packet as object) < 0
      ? null
      : this.writer.copy()
  }

  /**
   * Encodes an inner RPC packet without adding a second compression layer
   * @param packet what's being sent
   */
  public override encodeInner(packet: unknown): Uint8Array | null {
    if (this.compression === null) return this.encode(packet)

    const entry = this.entryOf(packet)
    if (entry === null) return null

    const writer = this.writer
    const lengthSize = this.lengthSize
    const prefixSize = lengthSize + 1

    entry.shape.clearCaches()
    writer.start(prefixSize + this.opcodeSize)
    entry.shape.write(packet as object, writer)
    writer.put(prefixSize, this.opcodeSize, entry.opcode)

    const rawLength = writer.length - prefixSize
    if (rawLength > this.compression.maxDecompressedBytes) {
      throw new EncoderError('Packet is too large')
    }

    const frameSize = 1 + rawLength
    if (frameSize > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    writer.put(0, lengthSize, frameSize)
    writer.put(lengthSize, 1, 0)
    return writer.copy()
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
    const entry = this.entryOf(packet)
    if (entry === null) return -1

    let bodyBound: number
    try {
      bodyBound = entry.shape.bound(packet as object)
    } catch (error) {
      entry.shape.clearCaches()
      throw error
    }

    if (!Number.isFinite(bodyBound)) {
      entry.shape.clearCaches()
      return -1
    }

    const rawBound = this.opcodeSize + bodyBound
    const compression = this.compression
    if (compression !== null) {
      if (rawBound >= compression.threshold) {
        entry.shape.clearCaches()
        return -1
      }

      const room = this.lengthSize + 1 + rawBound
      this.measured = entry
      this.room = room
      return room
    }

    const room = this.lengthSize + rawBound
    this.measured = entry
    this.room = room
    return room
  }

  /**
   * Writes the packet measure just sized straight into room made for it
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const entry = this.measured
    if (entry === null) return -1

    this.measured = null
    const fast = entry.fastWrite
    if (fast !== null) return fast(packet as object, target, offset)

    const compression = this.compression
    const prefixSize =
      compression === null ? this.lengthSize : this.lengthSize + 1
    try {
      this.writer.into(target, offset, this.room, prefixSize + this.opcodeSize)
      return compression === null
        ? this.body(entry, packet as object)
        : this.uncompressedBody(entry, packet as object, compression)
    } finally {
      this.writer.release()
      entry.shape.clearCaches()
    }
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
      size = this.readInteger(
        prefix.array,
        prefix.arrayOffset + prefix.readerIndex,
        lengthSize,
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

      size = this.readInteger(scratch, 0, lengthSize)
    }

    const minSize = this.compression === null ? this.opcodeSize : 1
    if (size < minSize || size > this.maxFrameLength) return -1

    const frameLength = lengthSize + size
    return total < frameLength ? -1 : frameLength
  }

  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    this.clearFailurePolicy()
    if (this.compression !== null) {
      return this.decodeCompressed(input, this.compression, true)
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
    const entry = this.opcodes[opcode] ?? null
    if (entry === null) {
      input.readerIndex = end
      throw new DecoderError('Packet is unknown')
    }

    const fast = entry.fastRead
    if (fast !== null) {
      input.readerIndex = end
      return fast(bytes, opcodeOffset + this.opcodeSize, base + end)
    }

    const reader = this.reader
    reader.begin(input, end)
    reader.size(lengthSize)
    if (this.opcodeSize === 1) reader.uint8()
    else reader.uint16()

    let packet: object
    let finished: boolean
    try {
      packet = entry.shape.read(reader)
      finished = reader.position === end
    } finally {
      reader.reset()
      input.readerIndex = end
    }

    if (!finished) throw new DecoderError('Packet has bytes left over')

    return packet
  }

  /**
   * Decodes one RPC envelope body while rejecting nested compression
   * @param input envelope payload bytes
   */
  public override decodeInner(input: ByteBuf): object | null {
    if (this.compression === null) return this.decode(input)

    this.clearFailurePolicy()
    return this.decodeCompressed(input, this.compression, false)
  }

  /**
   * Packet class read from the frame opcode without decoding fields, or null
   * @param bytes encoded wire frame
   */
  public override packetType(bytes: Uint8Array): unknown {
    const start = this.lengthSize
    if (this.compression !== null) {
      if (bytes.length < start + 1 + this.opcodeSize) return null
      if (bytes[start] !== 0) return null

      const opcode = this.readInteger(bytes, start + 1, this.opcodeSize)
      return this.writeOpcodes.get(opcode) ?? this.opcodes[opcode]?.type ?? null
    }

    if (bytes.length < start + this.opcodeSize) return null

    const opcode = this.readInteger(bytes, start, this.opcodeSize)
    return this.writeOpcodes.get(opcode) ?? this.opcodes[opcode]?.type ?? null
  }

  /**
   * Encodes a packet with a leading compression flag and optional Zstd compression
   * @param entry packet registration
   * @param packet what's being sent
   * @param config compression settings
   */
  private encodeCompressed(
    entry: Entry,
    packet: object,
    config: CompressionConfig,
  ): Uint8Array {
    const writer = this.writer
    const lengthSize = this.lengthSize
    const prefixSize = lengthSize + 1

    entry.shape.clearCaches()
    writer.start(prefixSize + this.opcodeSize)
    entry.shape.write(packet, writer)
    writer.put(prefixSize, this.opcodeSize, entry.opcode)

    const rawLength = writer.length - prefixSize
    if (rawLength > config.maxDecompressedBytes) {
      throw new EncoderError('Packet is too large')
    }

    if (rawLength >= config.threshold) {
      const raw = writer.slice(prefixSize)
      const compressed =
        config.level === undefined
          ? Bun.zstdCompressSync(raw)
          : Bun.zstdCompressSync(raw, {
              /**
               * Zstd compression level
               */
              level: config.level,
            })

      if (
        compressed.length < rawLength &&
        rawLength <= compressed.length * config.maxCompressionRatio
      ) {
        const frameSize = 1 + compressed.length
        if (frameSize > this.maxFrameLength) {
          throw new EncoderError('Packet is too large')
        }

        const out = new Uint8Array(lengthSize + frameSize)
        this.putInteger(out, 0, lengthSize, frameSize)
        out[lengthSize] = 1
        out.set(compressed, prefixSize)
        return out
      }
    }

    const frameSize = 1 + rawLength
    if (frameSize > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    writer.put(0, lengthSize, frameSize)
    writer.put(lengthSize, 1, 0)
    return writer.copy()
  }

  /**
   * Decodes one framed packet carrying a leading compression flag
   * @param input bytes so far
   * @param config compression settings
   * @param allowCompressed whether compressed payloads are accepted
   */
  private decodeCompressed(
    input: ByteBuf,
    config: CompressionConfig,
    allowCompressed: boolean,
  ): object | null {
    const available = input.readableBytes
    const lengthSize = this.lengthSize
    if (available < lengthSize) return null

    const bytes = input.array
    const base = input.arrayOffset
    const readerIndex = input.readerIndex
    const start = base + readerIndex
    const size = this.readInteger(bytes, start, lengthSize)

    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size < 1) throw new DecoderError('Frame is too short')
    if (available < lengthSize + size) return null

    const end = readerIndex + lengthSize + size
    const flagOffset = start + lengthSize
    const flag = bytes[flagOffset] ?? 0
    if (flag === 0) {
      if (size < 1 + this.opcodeSize) {
        input.readerIndex = end
        throw new DecoderError('Frame is too short')
      }

      const opcodeOffset = flagOffset + 1
      const opcode = this.readInteger(bytes, opcodeOffset, this.opcodeSize)
      const entry = this.opcodes[opcode] ?? null
      if (entry === null) {
        input.readerIndex = end
        throw new DecoderError('Packet is unknown')
      }

      const fast = entry.fastRead
      if (fast !== null) {
        input.readerIndex = end
        return fast(bytes, opcodeOffset + this.opcodeSize, base + end)
      }

      const reader = this.reader
      reader.begin(input, end)
      reader.size(lengthSize)
      reader.uint8()
      if (this.opcodeSize === 1) reader.uint8()
      else reader.uint16()

      let packet: object
      let finished: boolean
      try {
        packet = entry.shape.read(reader)
        finished = reader.position === end
      } finally {
        input.readerIndex = end
      }

      if (!finished) throw new DecoderError('Packet has bytes left over')

      return packet
    }

    if (flag !== 1) {
      input.readerIndex = end
      throw new DecoderError('Compression flag is invalid')
    }

    if (!allowCompressed) {
      input.readerIndex = end
      throw new DecoderError('Nested compression is not allowed')
    }

    const compressedLength = size - 1
    input.readerIndex = end
    if (compressedLength === 0) throw new DecoderError('Frame is too short')

    const compressed = bytes.subarray(
      flagOffset + 1,
      flagOffset + 1 + compressedLength,
    )
    if (
      compressed.length >= 4 &&
      ((compressed[0] ?? 0) & 0xf0) === 0x50 &&
      compressed[1] === 0x2a &&
      compressed[2] === 0x4d &&
      compressed[3] === 0x18
    ) {
      throw new DecoderError('Compressed frame is invalid')
    }

    if (
      compressed.length < 4 ||
      compressed[0] !== 0x28 ||
      compressed[1] !== 0xb5 ||
      compressed[2] !== 0x2f ||
      compressed[3] !== 0xfd
    ) {
      throw new DecoderError('Decompression failed')
    }

    const declared = BinaryProtocol.zstdContentSize(compressed)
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

    if (declared < this.opcodeSize) {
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

    if (decompressed.length < this.opcodeSize) {
      throw new DecoderError('Frame is too short')
    }

    const opcode = this.readInteger(decompressed, 0, this.opcodeSize)
    const entry = this.opcodes[opcode] ?? null
    if (entry === null) throw new DecoderError('Packet is unknown')

    try {
      const fast = entry.fastRead
      if (fast !== null) {
        return fast(decompressed, this.opcodeSize, decompressed.length)
      }

      const buffer = ByteBuf.wrap(decompressed)
      const reader = this.reader
      reader.begin(buffer, decompressed.length)
      try {
        if (this.opcodeSize === 1) reader.uint8()
        else reader.uint16()

        const packet = entry.shape.read(reader)
        if (reader.position !== decompressed.length) {
          throw new DecoderError('Packet has bytes left over')
        }

        return packet
      } finally {
        reader.reset()
      }
    } catch (error) {
      if (entry.invalid !== null) this.markFailurePolicy(entry.invalid)
      throw error
    }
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
    if (this.compression !== null) {
      if (raw.length < start + 1 + this.opcodeSize) return null
      if (raw[start] !== 0) return null

      const opcode = this.readInteger(raw, start + 1, this.opcodeSize)
      return this.opcodes[opcode]?.invalid ?? null
    }

    if (raw.length < start + this.opcodeSize) return null

    const opcode = this.readInteger(raw, start, this.opcodeSize)
    return this.opcodes[opcode]?.invalid ?? null
  }

  /**
   * Reads a 1, 2 or 4 byte unsigned integer in the protocol's byte order
   * @param bytes source array
   * @param offset starting byte index
   * @param width byte width
   */
  private readInteger(
    bytes: Uint8Array,
    offset: number,
    width: 1 | 2 | 4,
  ): number {
    if (width === 1) return bytes[offset] ?? 0
    if (width === 2) {
      const first = bytes[offset] ?? 0
      const second = bytes[offset + 1] ?? 0
      return this.little ? first | (second << 8) : (first << 8) | second
    }

    const first = bytes[offset] ?? 0
    const second = bytes[offset + 1] ?? 0
    const third = bytes[offset + 2] ?? 0
    const fourth = bytes[offset + 3] ?? 0
    return this.little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }

  /**
   * Writes a 1, 2 or 4 byte unsigned integer in the protocol's byte order
   * @param target destination array
   * @param offset starting byte index
   * @param width byte width
   * @param value integer value
   */
  private putInteger(
    target: Uint8Array,
    offset: number,
    width: 1 | 2 | 4,
    value: number,
  ): void {
    if (width === 1) {
      target[offset] = value
      return
    }

    if (width === 2) {
      if (this.little) {
        target[offset] = value
        target[offset + 1] = value >>> 8
      } else {
        target[offset] = value >>> 8
        target[offset + 1] = value
      }

      return
    }

    if (this.little) {
      target[offset] = value
      target[offset + 1] = value >>> 8
      target[offset + 2] = value >>> 16
      target[offset + 3] = value >>> 24
      return
    }

    target[offset] = value >>> 24
    target[offset + 1] = value >>> 16
    target[offset + 2] = value >>> 8
    target[offset + 3] = value
  }

  /**
   * Validates a single Zstd frame structure and reads its declared content size, or null
   * @param bytes compressed frame bytes
   */
  private static zstdContentSize(bytes: Uint8Array): number | null {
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

  /**
   * Why a layout can't be used, or null
   * @param options how frames are laid out
   * @param maxFrameLength the frame limit it would get
   * @param largest the biggest length its length field holds
   * @param compression resolved compression settings, or null
   */
  private static refusal(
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

  /**
   * Buffering limits for each codec
   */
  private decoderOptions(): DecoderOptions {
    return { maxCumulation: this.maxCumulation }
  }

  /**
   * Why a packet can't go under an opcode, or null
   * @param opcode its number on the wire
   * @param type the packet class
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
   * Encodes a packet into the shared writer's own buffer and says how long it is
   * @param entry what the packet is
   * @param packet what's being sent
   */
  private fillEntry(entry: Entry, packet: object): number {
    entry.shape.clearCaches()
    this.writer.start(this.lengthSize + this.opcodeSize)
    return this.body(entry, packet)
  }

  /**
   * Writes a started packet's fields and header and says how long it is
   * @param entry what the packet is
   * @param packet what's being sent
   */
  private body(entry: Entry, packet: object): number {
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
   * Writes a started packet's fields and uncompressed compressed-mode header
   * @param entry what the packet is
   * @param packet what's being sent
   * @param config compression settings
   */
  private uncompressedBody(
    entry: Entry,
    packet: object,
    config: CompressionConfig,
  ): number {
    const writer = this.writer
    const lengthSize = this.lengthSize

    entry.shape.write(packet, writer)

    const size = writer.length
    const frameSize = size - lengthSize
    const rawLength = frameSize - 1
    if (
      rawLength > config.maxDecompressedBytes ||
      frameSize > this.maxFrameLength
    ) {
      throw new EncoderError('Packet is too large')
    }

    writer.put(0, lengthSize, frameSize)
    writer.put(lengthSize, 1, 0)
    writer.put(lengthSize + 1, this.opcodeSize, entry.opcode)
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
   * @param packet what's being sent
   */
  private entryOf(packet: unknown): Entry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastEntry

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastEntry = entry
    return entry
  }
}
