import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { JsonField } from '../../../field/json/index.ts'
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
  type BrowserDelimiter,
  type BrowserHandshakeOptions,
  type BrowserRole,
  type BrowserRpcOptions,
  type BrowserWire,
} from '../../terms/index.ts'

/**
 * Options for a browser JSON protocol
 */
export type BrowserJsonOptions = {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields

  /**
   * Most bytes a frame may take, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Stream delimiter expected inside RPC envelopes, line by default
   */
  readonly delimiter?: BrowserDelimiter
}

/**
 * One packet registered on a browser JSON protocol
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
 * Browser JSON protocol matching JsonProtocol.websocket()
 * @class
 */
export class BrowserJsonProtocol implements BrowserWire {
  /**
   * Largest frame body allowed by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Shared UTF-8 encoder
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Shared fatal UTF-8 decoder
   */
  private static readonly textDecoder: TextDecoder =
    /* @__PURE__ */ new TextDecoder('utf-8', {
      /**
       * Rejects malformed byte sequences
       */
      fatal: true,
    })

  /**
   * Deepest JSON nesting allowed on decode
   */
  private static readonly deepest: number = 256

  /**
   * Tree leaf encoding style for JSON
   */
  private static readonly style: TreeStyle = {
    text: false,
    bigints: false,
    bytes: false,
  }

  /**
   * Wire format identifier
   */
  public readonly format: 'json'

  /**
   * Uses WebSocket text frames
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
   * Maximum frame byte length
   */
  private readonly maxFrameLength: number

  /**
   * Delimiter byte used inside RPC envelopes
   */
  private readonly delimiter: number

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
   * @param key type tag property name
   * @param unknownFields unknown field handling policy
   * @param maxFrameLength maximum frame byte length
   * @param delimiter RPC inner delimiter byte
   */
  private constructor(
    key: string,
    unknownFields: UnknownFields,
    maxFrameLength: number,
    delimiter: number,
  ) {
    this.format = 'json'
    this.binary = false
    this.handshakeOptions = null
    this.rpcOptions = null
    this.key = key
    this.maxFrameLength = maxFrameLength
    this.delimiter = delimiter
    this.treeStyle =
      unknownFields === 'strip'
        ? { ...BrowserJsonProtocol.style, unknownFields: 'strip' }
        : BrowserJsonProtocol.style
    this.names = new Map<string, TreeEntry>()
    this.types = new Map<unknown, TreeEntry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.hasHandshake = false
    this.hasRpc = false
    this.hasHandoff = false
  }

  /**
   * Creates an empty browser JSON protocol
   * @param options framing and tag settings
   */
  public static of(options: BrowserJsonOptions = {}): BrowserJsonProtocol {
    const key = options.key ?? 'type'
    const unknownFields = options.unknownFields ?? 'reject'
    const maxFrameLength =
      options.maxFrameLength ?? BrowserJsonProtocol.defaultMaxFrameLength
    const delimiter = (options.delimiter ?? 'line') === 'line' ? 0x0a : 0x00

    const reason = BrowserJsonProtocol.refusal(
      key,
      unknownFields,
      maxFrameLength,
    )
    if (reason !== null) throw new Error(reason)

    return new BrowserJsonProtocol(
      key,
      unknownFields,
      maxFrameLength,
      delimiter,
    )
  }

  /**
   * Adds a packet under its JSON wire name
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
   * Encodes an outbound packet as a single JSON object string
   * @param packet outbound packet instance
   */
  public encode(packet: object): string {
    const text = this.stringify(packet)
    if (
      text.length * 3 > this.maxFrameLength &&
      BrowserJsonProtocol.textEncoder.encode(text).length > this.maxFrameLength
    ) {
      throw new EncoderError('Frame is too large')
    }

    return text
  }

  /**
   * Decodes a WebSocket JSON text message into a packet
   * @param data inbound text or UTF-8 bytes
   */
  public decode(data: string | Uint8Array): object {
    let text: string
    if (typeof data === 'string') {
      if (data.length > this.maxFrameLength) {
        throw new DecoderError('Frame is too large')
      }

      if (
        data.length * 3 > this.maxFrameLength &&
        BrowserJsonProtocol.textEncoder.encode(data).length >
          this.maxFrameLength
      ) {
        throw new DecoderError('Frame is too large')
      }

      text = data
    } else {
      if (data.length > this.maxFrameLength) {
        throw new DecoderError('Frame is too large')
      }

      try {
        text = BrowserJsonProtocol.textDecoder.decode(data)
      } catch (cause) {
        throw new DecoderError('Text is invalid', { cause })
      }
    }

    JsonField.scan(text, BrowserJsonProtocol.deepest, 'Packet is too deep')

    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (cause) {
      throw new DecoderError('Packet is invalid', { cause })
    }

    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new DecoderError('Packet is invalid')
    }

    const record = raw as Record<string, unknown>
    const name = record[this.key]
    if (typeof name !== 'string') throw new DecoderError('Packet is unknown')

    const entry = this.names.get(name)
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    return entry.shape.readPlain(record, this.key)
  }

  /**
   * Encodes a packet with its trailing stream delimiter for an RPC envelope
   * @param packet outbound request packet
   */
  public encodeInner(packet: object): Uint8Array {
    const body = BrowserJsonProtocol.textEncoder.encode(this.stringify(packet))
    if (body.length > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    const framed = new Uint8Array(body.length + 1)
    framed.set(body, 0)
    framed[body.length] = this.delimiter
    return framed
  }

  /**
   * Decodes a stream-delimited JSON packet from an RPC reply body
   * @param bytes raw inner envelope bytes
   */
  public decodeInner(bytes: Uint8Array): object {
    const size = bytes.length
    if (size < 2 || bytes[size - 1] !== this.delimiter) {
      throw new DecoderError('Packet is invalid')
    }

    let contentEnd = size - 1
    if (this.delimiter === 0x0a && bytes[contentEnd - 1] === 0x0d) {
      contentEnd -= 1
    }

    if (contentEnd === 0 || contentEnd > this.maxFrameLength) {
      throw new DecoderError(
        contentEnd === 0 ? 'Packet is invalid' : 'Frame is too large',
      )
    }

    for (let index = 0; index < contentEnd; index++) {
      if (bytes[index] === this.delimiter) {
        throw new DecoderError('Packet is invalid')
      }
    }

    return this.decode(bytes.subarray(0, contentEnd))
  }

  /**
   * Serialises an outbound packet to JSON and checks its lower-bound length
   * @param packet outbound packet instance
   */
  private stringify(packet: object): string {
    const entry = this.types.get(packet.constructor)
    if (entry === undefined) throw new EncoderError('Packet is unknown')

    const record: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, record)

    const text = JSON.stringify(record)
    if (text.length > this.maxFrameLength) {
      throw new EncoderError('Frame is too large')
    }

    return text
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
   * Why protocol options cannot be used, or null
   * @param key type property name
   * @param unknownFields unknown field policy
   * @param maxFrameLength maximum frame length
   */
  private static refusal(
    key: string,
    unknownFields: UnknownFields,
    maxFrameLength: number,
  ): string | null {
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

    if (!Number.isInteger(maxFrameLength) || maxFrameLength < 1) {
      return 'Frame length is invalid'
    }

    return null
  }
}
