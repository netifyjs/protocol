import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import {
  ControlPackets,
  type ControlPacket,
} from '../../../../control/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { ResumeLimits } from '../../../../session/resume/limits/index.ts'
import { ResumeLog } from '../../../../session/resume/log/index.ts'
import type { AnyEntity } from '../../../../sync/any/index.ts'
import type { EntityType } from '../../../../sync/entity/index.ts'
import type { EntityKinds } from '../../../../sync/kinds/index.ts'
import {
  TreeShape,
  type TreeStyle,
  type UnknownFields,
} from '../../../../format/tree/index.ts'
import { BrowserRpcTerms } from '../../../terms/check/index.ts'
import type { BrowserHandshakeOptions } from '../../../terms/handshake/index.ts'
import type { BrowserResumeOptions } from '../../../terms/resume/index.ts'
import type { BrowserRole } from '../../../terms/role/index.ts'
import type { BrowserRpcOptions } from '../../../terms/rpc/index.ts'
import type { BrowserWire } from '../../../terms/wire/index.ts'
import { JsonFraming } from '../framing/index.ts'
import type { BrowserDelimiter } from '../../../terms/delimiter/index.ts'

/**
 * One packet registered on a browser JSON protocol
 */
export type JsonEntry = {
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
 * Browser JSON protocol matching JsonProtocol.websocket()
 * @class
 */
export class BrowserJsonProtocol implements BrowserWire {
  /**
   * Largest frame body allowed by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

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
   * JSON sizing, parsing and delimiter framing helper
   */
  private readonly framing: JsonFraming

  /**
   * Leaf and unknown-field style passed to TreeShape
   */
  private readonly treeStyle: TreeStyle

  /**
   * Inbound packets by wire name
   */
  private readonly names: Map<string, JsonEntry>

  /**
   * Outbound packets by class
   */
  private readonly types: Map<unknown, JsonEntry>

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
   * How much to keep for a dropped connection, or null
   */
  private keeps: ResumeLimits | null

  /**
   * Entity classes both ends know, or null
   */
  private kinds: EntityKinds | null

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
    this.framing = new JsonFraming(maxFrameLength, delimiter)
    this.treeStyle =
      unknownFields === 'strip'
        ? { ...BrowserJsonProtocol.style, unknownFields: 'strip' }
        : BrowserJsonProtocol.style
    this.names = new Map<string, JsonEntry>()
    this.types = new Map<unknown, JsonEntry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.hasHandshake = false
    this.hasRpc = false
    this.hasHandoff = false
    this.keeps = null
    this.kinds = null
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
    const entry: JsonEntry = { name, type, shape }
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
   * Registers reserved handshake packets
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
   * Registers reserved RPC envelope packets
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
   * Registers reserved shard handoff packets
   */
  public enableHandoff(): this {
    if (this.hasHandoff) return this

    this.addControl(ControlPackets.moves)
    this.hasHandoff = true
    return this
  }

  /**
   * Encodes an outbound packet as a single JSON object string
   * @param packet outbound packet instance
   */
  public encode(packet: object): string {
    return this.framing.encode(this.toRecord(packet))
  }

  /**
   * Decodes a WebSocket JSON text message into a packet
   * @param data inbound text or UTF-8 bytes
   */
  public decode(data: string | Uint8Array): object {
    const record = this.framing.parse(data)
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
    return this.framing.frameInner(this.toRecord(packet))
  }

  /**
   * Decodes a stream-delimited JSON packet from an RPC reply body
   * @param bytes raw inner envelope bytes
   */
  public decodeInner(bytes: Uint8Array): object {
    return this.decode(this.framing.unframeInner(bytes))
  }

  /**
   * Writes a packet into its tagged wire object
   * @param packet outbound packet instance
   */
  private toRecord(packet: object): Record<string, unknown> {
    const entry = this.types.get(packet.constructor)
    if (entry === undefined) throw new EncoderError('Packet is unknown')

    const record: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, record)
    return record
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
