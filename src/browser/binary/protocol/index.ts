import type { ResumeLimits } from '../../../session/resume/limits/index.ts'
import { ResumeLog } from '../../../session/resume/log/index.ts'
import type { AnyEntity } from '../../../sync/any/index.ts'
import type { EntityType } from '../../../sync/entity/index.ts'
import type { EntityKinds } from '../../../sync/kinds/index.ts'
import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { ControlPackets, type ControlPacket } from '../../../control/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { BrowserRpcTerms } from '../../terms/check/index.ts'
import type { BrowserHandshakeOptions } from '../../terms/handshake/index.ts'
import type { BrowserResumeOptions } from '../../terms/resume/index.ts'
import type { BrowserRole } from '../../terms/role/index.ts'
import type { BrowserRpcOptions } from '../../terms/rpc/index.ts'
import type { BrowserWire } from '../../terms/wire/index.ts'
import { BrowserBinaryReader } from '../codec/reader/index.ts'
import { BrowserBinaryShape } from '../codec/shape/index.ts'
import { BrowserBinaryWriter } from '../codec/writer/index.ts'
import type { BrowserEndian } from '../../terms/endian/index.ts'

/**
 * One packet registered on a binary browser protocol
 */
export type BinaryEntry = {
  /**
   * Wire opcode number
   */
  readonly opcode: number

  /**
   * Packet class
   */
  readonly type: SchemaType<object>

  /**
   * Compiled browser binary shape
   */
  readonly shape: BrowserBinaryShape<object>
}

/**
 * Options for a browser binary protocol
 */
export type BrowserBinaryOptions = {
  /**
   * Bytes in the frame length prefix
   */
  readonly length: 1 | 2 | 4

  /**
   * Bytes in the opcode after the length prefix
   */
  readonly opcode: 1 | 2

  /**
   * Byte order of every multi-byte number, big by default
   */
  readonly endian?: BrowserEndian

  /**
   * Most bytes a frame body may take after its length prefix
   */
  readonly maxFrameLength?: number
}

/**
 * Browser binary protocol matching BinaryProtocol.websocket()
 * @class
 */
export class BrowserBinaryProtocol implements BrowserWire {
  /**
   * Largest frame body allowed by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Wire format identifier
   */
  public readonly format: 'binary'

  /**
   * Uses WebSocket binary frames
   */
  public readonly binary: boolean

  /**
   * Handshake terms configured on the protocol, or null
   */
  public handshakeOptions: BrowserHandshakeOptions | null

  /**
   * RPC settings configured on the protocol, or null
   */
  public rpcOptions: BrowserRpcOptions | null

  /**
   * Bytes in each frame's length prefix
   */
  private readonly lengthSize: 1 | 2 | 4

  /**
   * Bytes in each frame's opcode
   */
  private readonly opcodeSize: 1 | 2

  /**
   * Maximum bytes in a frame body after its length prefix
   */
  private readonly maxFrameLength: number

  /**
   * Whether multi-byte integers are little endian
   */
  private readonly little: boolean

  /**
   * Inbound entries indexed by opcode
   */
  private readonly opcodes: (BinaryEntry | null)[]

  /**
   * Outbound entries indexed by packet class
   */
  private readonly types: Map<unknown, BinaryEntry>

  /**
   * Compiled shapes shared across nested schemas
   */
  private readonly shapes: Map<unknown, BrowserBinaryShape<unknown>>

  /**
   * Reusable pure-Web binary reader
   */
  private readonly reader: BrowserBinaryReader

  /**
   * Reusable pure-Web binary writer
   */
  private readonly writer: BrowserBinaryWriter

  /**
   * Whether handshake packets have been registered
   */
  private hasHandshake: boolean

  /**
   * Whether RPC packets have been registered
   */
  private hasRpc: boolean

  /**
   * Whether handoff packets have been registered
   */
  private hasHandoff: boolean

  /**
   * How much to keep for a dropped connection, or null
   */
  private keeps: ResumeLimits | null

  /**
   * Entity classes both ends know, or null
   */
  private kinds: EntityKinds | null

  /**
   * @param options frame layout settings
   * @param maxFrameLength resolved maximum frame length
   */
  private constructor(options: BrowserBinaryOptions, maxFrameLength: number) {
    const endian = options.endian ?? 'big'

    this.format = 'binary'
    this.binary = true
    this.handshakeOptions = null
    this.rpcOptions = null
    this.lengthSize = options.length
    this.opcodeSize = options.opcode
    this.maxFrameLength = maxFrameLength
    this.little = endian === 'little'
    this.opcodes = new Array<BinaryEntry | null>(
      2 ** (8 * options.opcode),
    ).fill(null)
    this.types = new Map<unknown, BinaryEntry>()
    this.shapes = new Map<unknown, BrowserBinaryShape<unknown>>()
    this.reader = new BrowserBinaryReader(endian)
    this.writer = new BrowserBinaryWriter(
      options.length + maxFrameLength,
      endian,
    )
    this.hasHandshake = false
    this.hasRpc = false
    this.hasHandoff = false
    this.keeps = null
    this.kinds = null
  }

  /**
   * Creates an empty browser binary protocol
   * @param options frame layout settings
   */
  public static of(options: BrowserBinaryOptions): BrowserBinaryProtocol {
    const largest = 2 ** (8 * options.length) - 1
    const maxFrameLength =
      options.maxFrameLength ??
      Math.min(largest, BrowserBinaryProtocol.defaultMaxFrameLength)

    const reason = BrowserBinaryProtocol.refusal(
      options,
      maxFrameLength,
      largest,
    )
    if (reason !== null) throw new Error(reason)

    return new BrowserBinaryProtocol(options, maxFrameLength)
  }

  /**
   * Adds a packet under its numeric wire opcode
   * @param opcode wire opcode number
   * @param type packet class
   * @param sender endpoint that sends it, or null for both
   */
  public add<P extends object>(
    opcode: number,
    type: SchemaType<P>,
    sender: BrowserRole | null = null,
  ): this {
    const reads = sender !== 'client'
    const writes = sender === null || sender === 'client'
    const reason =
      this.clash(opcode, type, reads, writes) ??
      BrowserBinaryShape.refusal(type)
    if (reason !== null) throw new Error(reason)

    const shape = BrowserBinaryShape.of<P>(type, this.shapes)
    const entry: BinaryEntry = { opcode, type, shape }
    if (reads) this.opcodes[opcode] = entry
    if (writes) this.types.set(type, entry)

    return this
  }

  /**
   * Enables reserved handshake packets
   * @param options optional handshake terms
   */
  public handshake(options?: BrowserHandshakeOptions): this {
    return this.enableHandshake(options)
  }

  /**
   * Enables reserved RPC envelope packets
   * @param options optional RPC settings
   */
  public rpc(options?: BrowserRpcOptions): this {
    return this.enableRpc(options)
  }

  /**
   * Enables reserved shard handoff packets
   */
  public sharded(): this {
    return this.enableHandoff()
  }

  /**
   * Brings the session back after a dropped connection
   * @param options how much to keep
   */
  public resumable(options: BrowserResumeOptions = {}): this {
    if (this.keeps !== null) throw new Error('Protocol is already resumable')

    const limits = ResumeLog.limits(options)
    this.addControl(ControlPackets.resumes)
    this.keeps = limits
    return this
  }

  /**
   * How much to keep for a dropped connection, or null
   */
  public get resumeLimits(): ResumeLimits | null {
    return this.keeps
  }

  /**
   * Adds a class of entities the server shares
   * @param number number on the wire, the same on both ends
   * @param type the entity class
   */
  public entity<E extends AnyEntity>(
    number: number,
    type: EntityType<E>,
  ): this {
    if (this.kinds !== null) {
      this.kinds.add<E>(number, type)
      return this
    }

    const kinds = type.kinds()
    kinds.add<E>(number, type)
    this.addControl(ControlPackets.syncs)
    this.kinds = kinds
    return this
  }

  /**
   * Entity classes both ends know, or null
   */
  public get entityKinds(): EntityKinds | null {
    return this.kinds
  }

  /**
   * Registers reserved handshake packets under the top three opcodes
   * @param options optional handshake terms
   */
  public enableHandshake(options?: BrowserHandshakeOptions): this {
    if (options !== undefined) this.handshakeOptions = options
    if (this.hasHandshake) return this

    this.addControl(ControlPackets.handshake)
    this.hasHandshake = true
    return this
  }

  /**
   * Registers reserved RPC envelope packets under the opcodes below handoff
   * @param options optional RPC settings
   */
  public enableRpc(options?: BrowserRpcOptions): this {
    if (options !== undefined) {
      BrowserRpcTerms.check(options)
      this.rpcOptions = options
    }

    if (this.hasRpc) return this

    this.addControl(ControlPackets.rpc)
    this.hasRpc = true
    return this
  }

  /**
   * Registers reserved handoff packets under the opcodes below handshake
   */
  public enableHandoff(): this {
    if (this.hasHandoff) return this

    this.addControl(ControlPackets.moves)
    this.hasHandoff = true
    return this
  }

  /**
   * Encodes an outbound packet with its length prefix and opcode
   * @param packet outbound packet instance
   */
  public encode(packet: object): Uint8Array {
    const entry = this.types.get(packet.constructor)
    if (entry === undefined) throw new EncoderError('Packet is unknown')

    const writer = this.writer
    const lengthSize = this.lengthSize
    writer.start(lengthSize + this.opcodeSize)
    try {
      entry.shape.write(packet, writer)

      const bodySize = writer.length - lengthSize
      if (bodySize > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      writer.put(0, lengthSize, bodySize)
      writer.put(lengthSize, this.opcodeSize, entry.opcode)
      return writer.copy()
    } finally {
      writer.shrink()
    }
  }

  /**
   * Decodes one framed binary packet from a WebSocket binary message
   * @param data inbound binary frame bytes
   */
  public decode(data: string | Uint8Array): object {
    if (typeof data === 'string') {
      throw new DecoderError('Message is not binary')
    }

    const lengthSize = this.lengthSize
    if (data.length < lengthSize) throw new DecoderError('Packet is too short')

    const size = this.readInteger(data, 0, lengthSize)
    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size < this.opcodeSize) throw new DecoderError('Frame is too short')

    const frameEnd = lengthSize + size
    if (data.length < frameEnd) throw new DecoderError('Packet is too short')
    if (data.length > frameEnd) {
      throw new DecoderError('Packet has bytes left over')
    }

    const opcode = this.readInteger(data, lengthSize, this.opcodeSize)
    const entry = this.opcodes[opcode] ?? null
    if (entry === null) throw new DecoderError('Packet is unknown')

    const reader = this.reader
    reader.begin(data, lengthSize + this.opcodeSize, frameEnd)
    try {
      const packet = entry.shape.read(reader)
      if (reader.remaining > 0) {
        throw new DecoderError('Packet has bytes left over')
      }

      return packet
    } finally {
      reader.reset()
    }
  }

  /**
   * Encodes an inner packet for an RPC envelope body
   * @param packet outbound request packet
   */
  public encodeInner(packet: object): Uint8Array {
    return this.encode(packet)
  }

  /**
   * Decodes an inner packet from an RPC reply body
   * @param bytes raw inner envelope bytes
   */
  public decodeInner(bytes: Uint8Array): object {
    return this.decode(bytes)
  }

  /**
   * Reads a 1, 2 or 4 byte unsigned integer in the configured byte order
   * @param bytes backing array
   * @param offset first byte offset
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
   * Why a packet registration clashes with this protocol, or null
   * @param opcode wire opcode number
   * @param type packet class
   * @param reads whether the client reads this packet
   * @param writes whether the client writes this packet
   */
  private clash(
    opcode: number,
    type: SchemaType<unknown>,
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

    if (reads && this.opcodes[opcode] !== null) return 'Opcode is already used'
    if (writes && this.types.has(type)) return 'Packet is already registered'

    return null
  }

  /**
   * Why binary protocol options cannot be used, or null
   * @param options requested layout
   * @param maxFrameLength resolved maximum frame body length
   * @param largest largest length prefix value
   */
  private static refusal(
    options: BrowserBinaryOptions,
    maxFrameLength: number,
    largest: number,
  ): string | null {
    if (![1, 2, 4].includes(options.length)) {
      return 'Length size is invalid'
    }

    if (![1, 2].includes(options.opcode)) {
      return 'Opcode size is invalid'
    }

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
