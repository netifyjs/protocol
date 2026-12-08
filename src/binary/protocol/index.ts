import {
  DecoderError,
  EncoderError,
  type ByteBuf,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import type { SchemaType } from '../../schema/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import { Protocol, type DirectWriter, type Role } from '../../protocol/index.ts'
import { BinaryCodec } from '../codec/index.ts'
import { BinaryFrameCodec } from '../frames/index.ts'
import { BinaryShape } from '../shape/index.ts'
import { PacketReader } from '../reader/index.ts'
import { PacketWriter } from '../writer/index.ts'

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
   * Its schema as read and write steps
   */
  readonly shape: BinaryShape<object>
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
   * Packets by opcode
   */
  private readonly opcodes: (Entry | null)[]

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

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
   * @param options how frames are laid out
   * @param maxFrameLength most bytes a frame holds after its length
   */
  private constructor(options: BinaryOptions, maxFrameLength: number) {
    super(options.role ?? 'server')

    const endian = options.endian ?? 'big'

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
    this.opcodes = new Array<Entry | null>(2 ** (8 * options.opcode)).fill(null)
    this.types = new Map<unknown, Entry>()
    this.shapes = new Map<unknown, BinaryShape<unknown>>()
    this.reader = new PacketReader(endian)
    this.writer = new PacketWriter(options.length + maxFrameLength, endian)
    this.lastType = null
    this.lastEntry = null
    this.measured = null
    this.room = 0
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

    const reason = BinaryProtocol.refusal(options, maxFrameLength, largest)
    if (reason !== null) throw new Error(reason)

    return new BinaryProtocol(options, maxFrameLength)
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

    const entry: Entry = {
      opcode,
      shape: BinaryShape.of<P>(type, this.shapes),
    }
    if (reads) this.opcodes[opcode] = entry
    if (writes) this.types.set(type, entry)

    return this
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
    return this.fill(packet) < 0 ? null : this.writer.copy()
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

    const room =
      this.lengthSize + this.opcodeSize + entry.shape.bound(packet as object)
    if (!Number.isFinite(room)) return -1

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
    this.writer.into(
      target,
      offset,
      this.room,
      this.lengthSize + this.opcodeSize,
    )
    return this.body(entry, packet as object)
  }

  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    const reader = this.reader
    reader.begin(input, input.writerIndex)
    if (reader.remaining < this.lengthSize) return null

    const size = reader.size(this.lengthSize)
    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size < this.opcodeSize) throw new DecoderError('Frame is too short')
    if (reader.remaining < size) return null

    const end = reader.position + size
    reader.narrow(end)

    const opcode = this.opcodeSize === 1 ? reader.uint8() : reader.uint16()
    const entry = this.opcodes[opcode] ?? null
    if (entry === null) {
      input.readerIndex = end
      throw new DecoderError('Packet is unknown')
    }

    const packet = entry.shape.read(reader)
    const finished = reader.position === end

    input.readerIndex = end
    if (!finished) throw new DecoderError('Packet has bytes left over')

    return packet
  }

  /**
   * Why a layout can't be used, or null
   * @param options how frames are laid out
   * @param maxFrameLength the frame limit it would get
   * @param largest the biggest length its length field holds
   */
  private static refusal(
    options: BinaryOptions,
    maxFrameLength: number,
    largest: number,
  ): string | null {
    if (![1, 2, 4].includes(options.length)) return 'Length size is invalid'
    if (![1, 2].includes(options.opcode)) return 'Opcode size is invalid'
    if (
      !Number.isInteger(maxFrameLength) ||
      maxFrameLength < options.opcode ||
      maxFrameLength > largest
    ) {
      return 'Frame length is invalid'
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
   * Encodes a packet into the shared writer's own buffer and says how long it is, or -1
   * @param packet what's being sent
   */
  private fill(packet: unknown): number {
    const entry = this.entryOf(packet)
    if (entry === null) return -1

    this.writer.start(this.lengthSize + this.opcodeSize)
    return this.body(entry, packet as object)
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
