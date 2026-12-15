import {
  DecoderError,
  EncoderError,
  type ByteBuf,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../../describe/index.ts'
import { Arrive, Move } from '../../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../../handshake/packets/index.ts'
import type { InvalidOptions } from '../../../invalid/index.ts'
import {
  Protocol,
  type DirectWriter,
  type Role,
} from '../../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../../rpc/packets/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { BinaryCodec } from '../../codec/index.ts'
import { BinaryFrameCodec } from '../../frames/index.ts'
import { PacketReader } from '../../reader/index.ts'
import { BinaryShape } from '../../shape/layout/index.ts'
import { PacketWriter } from '../../writer/index.ts'
import { BinaryLayoutCheck } from '../check/index.ts'
import { BinaryCompressedCodec } from '../compressed/index.ts'
import type { CompressionConfig } from '../config/index.ts'
import type { BinaryEntry } from '../entry/index.ts'
import { WireIntegers } from '../integers/index.ts'
import type { BinaryOptions } from '../options/index.ts'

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
  private lastEntry: BinaryEntry | null

  /**
   * The packet the last measure found, or null
   */
  private measured: BinaryEntry | null

  /**
   * Room the last measure asked for
   */
  private room: number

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
            this.reader,
            this.writer,
            (policy: InvalidOptions): void => {
              this.markFailurePolicy(policy)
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

    const shape = BinaryShape.of<P>(type, this.shapes)
    let fixedRoom = -1
    if (shape.fixedOnly) {
      const raw = this.opcodeSize + shape.fixed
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
      fastRead: reads ? shape.compileFastRead(this.endian) : null,
      fastWrite: writes
        ? shape.compileFastWrite(
            this.endian,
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
   * @param packet instance being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const compressed = this.compressed
    if (compressed !== null) {
      const config = compressed.config
      const fast = entry.fastWrite
      if (fast !== null) {
        if (entry.fixedRoom >= 0) {
          const room = entry.fixedRoom
          const rawBound = room - this.lengthSize - 1
          if (entry.shape.exact) {
            if (
              rawBound <= config.maxDecompressedBytes &&
              1 + rawBound <= this.maxFrameLength
            ) {
              const bytes = new Uint8Array(room)
              fast(packet as object, bytes, 0)
              return bytes
            }
          } else if (room <= this.lengthSize + 3 * this.maxFrameLength) {
            const scratch = this.ensureScratch(room)
            const total = fast(packet as object, scratch, 0)
            return BinaryShape.copySlice(scratch, 0, total)
          }
        } else {
          const hasCaches = entry.shape.hasCaches
          if (hasCaches) entry.shape.clearCaches()

          const rawBound = this.opcodeSize + entry.shape.bound(packet as object)
          if (Number.isFinite(rawBound) && rawBound < config.threshold) {
            const room = this.lengthSize + 1 + rawBound
            if (entry.shape.exact) {
              if (
                rawBound <= config.maxDecompressedBytes &&
                1 + rawBound <= this.maxFrameLength
              ) {
                const bytes = new Uint8Array(room)
                if (!hasCaches) {
                  fast(packet as object, bytes, 0)
                  return bytes
                }

                try {
                  fast(packet as object, bytes, 0)
                  return bytes
                } finally {
                  entry.shape.clearCaches()
                }
              }
            } else if (room <= this.lengthSize + 3 * this.maxFrameLength) {
              const scratch = this.ensureScratch(room)
              if (!hasCaches) {
                const total = fast(packet as object, scratch, 0)
                return BinaryShape.copySlice(scratch, 0, total)
              }

              try {
                const total = fast(packet as object, scratch, 0)
                return BinaryShape.copySlice(scratch, 0, total)
              } finally {
                entry.shape.clearCaches()
              }
            }
          }

          if (hasCaches) entry.shape.clearCaches()
        }
      }

      return compressed.encode(entry, packet as object)
    }

    const fast = entry.fastWrite
    if (fast !== null) {
      if (entry.fixedRoom >= 0) {
        const room = entry.fixedRoom
        if (entry.shape.exact) {
          if (room - this.lengthSize <= this.maxFrameLength) {
            const bytes = new Uint8Array(room)
            fast(packet as object, bytes, 0)
            return bytes
          }
        } else if (room <= this.lengthSize + 3 * this.maxFrameLength) {
          const scratch = this.ensureScratch(room)
          const total = fast(packet as object, scratch, 0)
          return BinaryShape.copySlice(scratch, 0, total)
        }
      } else {
        const hasCaches = entry.shape.hasCaches
        if (hasCaches) entry.shape.clearCaches()

        const room =
          this.lengthSize +
          this.opcodeSize +
          entry.shape.bound(packet as object)
        if (Number.isFinite(room)) {
          if (entry.shape.exact) {
            if (room - this.lengthSize <= this.maxFrameLength) {
              const bytes = new Uint8Array(room)
              if (!hasCaches) {
                fast(packet as object, bytes, 0)
                return bytes
              }

              try {
                fast(packet as object, bytes, 0)
                return bytes
              } finally {
                entry.shape.clearCaches()
              }
            }
          } else if (room <= this.lengthSize + 3 * this.maxFrameLength) {
            const scratch = this.ensureScratch(room)
            if (!hasCaches) {
              const total = fast(packet as object, scratch, 0)
              return BinaryShape.copySlice(scratch, 0, total)
            }

            try {
              const total = fast(packet as object, scratch, 0)
              return BinaryShape.copySlice(scratch, 0, total)
            } finally {
              entry.shape.clearCaches()
            }
          }
        }

        if (hasCaches) entry.shape.clearCaches()
      }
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

    if (entry.fixedRoom >= 0) {
      this.measured = entry
      this.room = entry.fixedRoom
      return entry.fixedRoom
    }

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
    const compressed = this.compressed
    if (compressed !== null) {
      if (rawBound >= compressed.config.threshold) {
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
   * @param packet instance being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const entry = this.measured
    if (entry === null) return -1

    this.measured = null
    const fast = entry.fastWrite
    if (fast !== null) {
      if (!entry.shape.hasCaches) return fast(packet as object, target, offset)

      try {
        return fast(packet as object, target, offset)
      } finally {
        entry.shape.clearCaches()
      }
    }

    const compressed = this.compressed
    const prefixSize =
      compressed === null ? this.lengthSize : this.lengthSize + 1
    try {
      this.writer.into(target, offset, this.room, prefixSize + this.opcodeSize)
      return compressed === null
        ? this.body(entry, packet as object)
        : compressed.writeUncompressed(entry, packet as object)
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
    this.clearFailurePolicy()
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
    if (this.compressed === null) return this.decode(input)

    this.clearFailurePolicy()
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
   * Encodes a packet into the shared writer's own buffer and says how long it is
   * @param entry packet registration
   * @param packet instance being sent
   */
  private fillEntry(entry: BinaryEntry, packet: object): number {
    entry.shape.clearCaches()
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
}
