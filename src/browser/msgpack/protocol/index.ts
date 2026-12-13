import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { Arrive, Move } from '../../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../../handshake/packets/index.ts'
import { RpcReply, RpcRequest } from '../../../rpc/packets/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import {
  TreeShape,
  type TreeStyle,
  type UnknownFields,
} from '../../../tree/index.ts'
import {
  BrowserRpcTerms,
  type BrowserEndian,
  type BrowserHandshakeOptions,
  type BrowserRole,
  type BrowserRpcOptions,
  type BrowserWire,
} from '../../terms/index.ts'
import {
  BrowserMessagePackReader,
  BrowserMessagePackWriter,
} from '../codec/index.ts'

/**
 * Options for a browser MessagePack protocol
 */
export type BrowserMessagePackOptions = {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields

  /**
   * Most bytes a packet may take, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Bytes in the length prefix inside RPC envelopes, 4 by default
   */
  readonly length?: 1 | 2 | 4

  /**
   * Byte order of the RPC envelope length prefix, big by default
   */
  readonly endian?: BrowserEndian
}

/**
 * One packet registered on a browser MessagePack protocol
 */
type TreeEntry = {
  /**
   * Wire tag name
   */
  readonly name: string

  /**
   * Packet class
   */
  readonly type: SchemaType<object>

  /**
   * Compiled tree shape
   */
  readonly shape: TreeShape<object>
}

/**
 * Browser MessagePack protocol matching MessagePackProtocol.websocket()
 * @class
 */
export class BrowserMessagePackProtocol implements BrowserWire {
  /**
   * Largest packet body allowed by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Tree leaf encoding style for MessagePack
   */
  private static readonly style: TreeStyle = {
    text: false,
    bigints: true,
    bytes: true,
  }

  /**
   * Wire format identifier
   */
  public readonly format: 'msgpack'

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
   * Property naming each packet's type
   */
  private readonly key: string

  /**
   * Maximum packet byte length
   */
  private readonly maxFrameLength: number

  /**
   * Stream length prefix width used inside RPC envelopes
   */
  private readonly lengthSize: 1 | 2 | 4

  /**
   * Whether the RPC length prefix is little endian
   */
  private readonly little: boolean

  /**
   * Leaf and unknown-field style passed to TreeShape
   */
  private readonly treeStyle: TreeStyle

  /**
   * Inbound packets by wire name
   */
  private readonly names: Map<string, TreeEntry>

  /**
   * Outbound packets by class
   */
  private readonly types: Map<unknown, TreeEntry>

  /**
   * Compiled shapes shared across nested schemas
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Pure-Web MessagePack reader
   */
  private readonly reader: BrowserMessagePackReader

  /**
   * Pure-Web MessagePack writer
   */
  private readonly writer: BrowserMessagePackWriter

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
   * @param key type tag key name
   * @param unknownFields unknown field handling policy
   * @param maxFrameLength maximum frame length
   * @param lengthSize RPC inner length prefix width
   * @param endian RPC inner length byte order
   */
  private constructor(
    key: string,
    unknownFields: UnknownFields,
    maxFrameLength: number,
    lengthSize: 1 | 2 | 4,
    endian: BrowserEndian,
  ) {
    this.format = 'msgpack'
    this.binary = true
    this.handshakeOptions = null
    this.rpcOptions = null
    this.key = key
    this.maxFrameLength = maxFrameLength
    this.lengthSize = lengthSize
    this.little = endian === 'little'
    this.treeStyle =
      unknownFields === 'strip'
        ? { ...BrowserMessagePackProtocol.style, unknownFields: 'strip' }
        : BrowserMessagePackProtocol.style
    this.names = new Map<string, TreeEntry>()
    this.types = new Map<unknown, TreeEntry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.reader = new BrowserMessagePackReader()
    this.writer = new BrowserMessagePackWriter(maxFrameLength)
    this.hasHandshake = false
    this.hasRpc = false
    this.hasHandoff = false
  }

  /**
   * Creates an empty browser MessagePack protocol
   * @param options framing and tag settings
   */
  public static of(
    options: BrowserMessagePackOptions = {},
  ): BrowserMessagePackProtocol {
    const lengthSize = options.length ?? 4
    const largest = 2 ** (8 * lengthSize) - 1
    const maxFrameLength =
      options.maxFrameLength ??
      Math.min(largest, BrowserMessagePackProtocol.defaultMaxFrameLength)
    const key = options.key ?? 'type'
    const unknownFields = options.unknownFields ?? 'reject'
    const endian = options.endian ?? 'big'

    const reason = BrowserMessagePackProtocol.refusal(
      lengthSize,
      maxFrameLength,
      largest,
      key,
      unknownFields,
    )
    if (reason !== null) throw new Error(reason)

    return new BrowserMessagePackProtocol(
      key,
      unknownFields,
      maxFrameLength,
      lengthSize,
      endian,
    )
  }

  /**
   * Adds a packet under its MessagePack wire name
   * @param name wire tag name
   * @param type packet class
   * @param sender endpoint that sends it, or null for both
   */
  public add<P extends object>(
    name: string,
    type: SchemaType<P>,
    sender: BrowserRole | null = null,
  ): this {
    const reads = sender !== 'client'
    const writes = sender === null || sender === 'client'
    const reason = this.clash(name, type, reads, writes)
    if (reason !== null) throw new Error(reason)

    const shape = TreeShape.of<P>(type, this.treeStyle, this.shapes)
    const entry: TreeEntry = { name, type, shape }
    if (reads) this.names.set(name, entry)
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
   * Registers reserved handshake packets
   * @param options optional handshake terms
   */
  public enableHandshake(options?: BrowserHandshakeOptions): this {
    if (options !== undefined) this.handshakeOptions = options
    if (this.hasHandshake) return this

    this.add<Hello>('_hello', Hello, 'client')
      .add<Welcome>('_welcome', Welcome, 'server')
      .add<Refused>('_refused', Refused, 'server')
    this.hasHandshake = true
    return this
  }

  /**
   * Registers reserved RPC envelope packets
   * @param options optional RPC settings
   */
  public enableRpc(options?: BrowserRpcOptions): this {
    if (options !== undefined) {
      BrowserRpcTerms.check(options)
      this.rpcOptions = options
    }

    if (this.hasRpc) return this

    this.add<RpcRequest>('_req', RpcRequest).add<RpcReply>('_res', RpcReply)
    this.hasRpc = true
    return this
  }

  /**
   * Registers reserved shard handoff packets
   */
  public enableHandoff(): this {
    if (this.hasHandoff) return this

    this.add<Move>('_move', Move, 'server').add<Arrive>(
      '_arrive',
      Arrive,
      'client',
    )
    this.hasHandoff = true
    return this
  }

  /**
   * Encodes an outbound packet as raw MessagePack bytes without a length prefix
   * @param packet outbound packet instance
   */
  public encode(packet: object): Uint8Array {
    const entry = this.types.get(packet.constructor)
    if (entry === undefined) throw new EncoderError('Packet is unknown')

    const record: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, record)
    return this.writer.write(record)
  }

  /**
   * Decodes raw WebSocket MessagePack bytes into a packet
   * @param data inbound binary frame bytes
   */
  public decode(data: string | Uint8Array): object {
    if (typeof data === 'string') {
      throw new DecoderError('Message is not binary')
    }

    if (data.length > this.maxFrameLength) {
      throw new DecoderError('Frame is too large')
    }

    const raw = this.reader.read(data)
    if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

    const name = raw[this.key]
    if (typeof name !== 'string') throw new DecoderError('Packet is unknown')

    const entry = this.names.get(name)
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    return entry.shape.readPlain(raw, this.key)
  }

  /**
   * Encodes a packet with its stream length prefix for an RPC envelope
   * @param packet outbound request packet
   */
  public encodeInner(packet: object): Uint8Array {
    const body = this.encode(packet)
    const lengthSize = this.lengthSize
    const framed = new Uint8Array(lengthSize + body.length)
    this.putLength(framed, body.length)
    framed.set(body, lengthSize)
    return framed
  }

  /**
   * Decodes a length-prefixed MessagePack packet from an RPC reply body
   * @param bytes raw inner envelope bytes
   */
  public decodeInner(bytes: Uint8Array): object {
    const lengthSize = this.lengthSize
    if (bytes.length < lengthSize) throw new DecoderError('Packet is too short')

    const size = this.readLength(bytes)
    if (size === 0) throw new DecoderError('Frame is too short')
    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (bytes.length !== lengthSize + size) {
      throw new DecoderError('Packet is invalid')
    }

    return this.decode(bytes.subarray(lengthSize))
  }

  /**
   * Writes the stream length prefix into an inner RPC buffer
   * @param target destination byte array
   * @param value payload byte length
   */
  private putLength(target: Uint8Array, value: number): void {
    const size = this.lengthSize
    if (size === 1) {
      target[0] = value
      return
    }

    if (size === 2) {
      if (this.little) {
        target[0] = value
        target[1] = value >>> 8
      } else {
        target[0] = value >>> 8
        target[1] = value
      }

      return
    }

    if (this.little) {
      target[0] = value
      target[1] = value >>> 8
      target[2] = value >>> 16
      target[3] = value >>> 24
    } else {
      target[0] = value >>> 24
      target[1] = value >>> 16
      target[2] = value >>> 8
      target[3] = value
    }
  }

  /**
   * Reads the stream length prefix from an inner RPC buffer
   * @param bytes source byte array
   */
  private readLength(bytes: Uint8Array): number {
    const size = this.lengthSize
    if (size === 1) return bytes[0] ?? 0
    if (size === 2) {
      const first = bytes[0] ?? 0
      const second = bytes[1] ?? 0
      return this.little ? first | (second << 8) : (first << 8) | second
    }

    const first = bytes[0] ?? 0
    const second = bytes[1] ?? 0
    const third = bytes[2] ?? 0
    const fourth = bytes[3] ?? 0
    return this.little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }

  /**
   * Why a packet registration clashes with this protocol, or null
   * @param name wire tag name
   * @param type packet class
   * @param reads whether the client reads this packet
   * @param writes whether the client writes this packet
   */
  private clash(
    name: string,
    type: SchemaType<unknown>,
    reads: boolean,
    writes: boolean,
  ): string | null {
    if (name.length === 0) return 'Packet name is empty'
    if (reads && this.names.has(name)) return 'Packet name is already used'
    if (writes && this.types.has(type)) return 'Packet is already registered'
    if (type.schema.entries.some((entry): boolean => entry.name === this.key)) {
      return 'Field clashes with the type key'
    }

    return null
  }

  /**
   * Why MessagePack protocol options cannot be used, or null
   * @param lengthSize RPC length prefix width
   * @param maxFrameLength resolved maximum frame length
   * @param largest largest length prefix value
   * @param key type property name
   * @param unknownFields unknown field policy
   */
  private static refusal(
    lengthSize: 1 | 2 | 4,
    maxFrameLength: number,
    largest: number,
    key: string,
    unknownFields: UnknownFields,
  ): string | null {
    if (![1, 2, 4].includes(lengthSize)) {
      return 'Length size is invalid'
    }

    if (
      !Number.isInteger(maxFrameLength) ||
      maxFrameLength < 1 ||
      maxFrameLength > largest
    ) {
      return 'Frame length is invalid'
    }

    if (
      key.length === 0 ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      return 'Key is invalid'
    }

    if (!['reject', 'strip'].includes(unknownFields)) {
      return 'Unknown fields policy is invalid'
    }

    return null
  }
}
