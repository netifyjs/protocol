import {
  DecoderError,
  EncoderError,
  type ByteBuf,
  type DecoderOptions,
  type Endian,
} from '@netifyjs/netify'

import { BinaryCodec } from '../../binary/codec/index.ts'
import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../describe/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { InvalidOptions } from '../../invalid/index.ts'
import { Protocol, type DirectWriter, type Role } from '../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../rpc/packets/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import {
  TreeShape,
  type TreeStyle,
  type UnknownFields,
} from '../../tree/index.ts'
import { MessagePackFrameCodec } from '../frames/index.ts'
import { MessagePackReader } from '../reader/index.ts'
import { MessagePackShape } from '../shape/index.ts'
import { MessagePackWriter } from '../writer/index.ts'

/**
 * Bun's native UTF-8 decoder on a byte range
 */
type Utf8Slice = (this: Uint8Array, start: number, end: number) => string

/**
 * Where Bun keeps its native UTF-8 decoder
 */
type Utf8Source = {
  /**
   * Decodes a byte range
   */
  readonly utf8Slice: Utf8Slice
}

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
 * One packet the protocol knows
 */
type Entry = {
  /**
   * Its name on the wire
   */
  readonly name: string

  /**
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Its name pre-encoded as a MessagePack fixstr, or null
   */
  readonly nameBytes: Uint8Array | null

  /**
   * Pre-encoded fixmap header, type key and name bytes, or null
   */
  readonly prefixBytes: Uint8Array | null

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Compiled direct MessagePack codec, or null
   */
  readonly fast: MessagePackShape<object> | null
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
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Decodes UTF-8 straight from any Uint8Array
   */
  private static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Slice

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
   * Whether the length is little endian
   */
  private readonly little: boolean

  /**
   * Key naming each packet's type
   */
  private readonly key: string

  /**
   * Leaf and unknown-field decoding style for this protocol
   */
  private readonly treeStyle: TreeStyle

  /**
   * Key pre-encoded as a MessagePack fixstr, or null
   */
  private readonly keyBytes: Uint8Array | null

  /**
   * Packets by name
   */
  private readonly names: Map<string, Entry>

  /**
   * Outbound packet classes by wire name
   */
  private readonly writeNames: Map<string, unknown>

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
   * Reusable buffer for standalone direct encodes
   */
  private scratch: Uint8Array

  /**
   * Tiny buffer for reading a length prefix split across two chunks
   */
  private readonly splitScratch: Uint8Array

  /**
   * What the last measure encoded on the fallback path, a view into the writer
   */
  private staged: Uint8Array

  /**
   * Entry found by the last direct measure, or null
   */
  private measuredEntry: Entry | null

  /**
   * Whether the last measure used the direct path
   */
  private measuredFast: boolean

  /**
   * Last packet class encoded, or null
   */
  private lastType: unknown

  /**
   * Entry for the last packet class encoded, or null
   */
  private lastTyped: Entry | null

  /**
   * Pre-encoded header bytes of the last packet read directly, or null
   */
  private lastNameBytes: Uint8Array | null

  /**
   * Entry for the last packet read directly, or null
   */
  private lastNamed: Entry | null

  /**
   * @param options framing and tag
   * @param key key naming each packet's type
   * @param maxFrameLength most bytes a packet takes
   */
  private constructor(
    options: MessagePackOptions,
    key: string,
    maxFrameLength: number,
    unknownFields: UnknownFields,
  ) {
    super(options.role ?? 'server', options.invalid)

    const endian = options.endian ?? 'big'

    this.maxFrameLength = maxFrameLength
    this.lengthSize = options.length ?? 4
    this.little = endian === 'little'
    this.key = key
    this.treeStyle =
      unknownFields === 'strip'
        ? { ...MessagePackProtocol.style, unknownFields: 'strip' }
        : MessagePackProtocol.style
    this.keyBytes = MessagePackShape.encodeKey(key)
    this.names = new Map<string, Entry>()
    this.writeNames = new Map<string, unknown>()
    this.types = new Map<unknown, Entry>()
    this.registered = []
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.reader = new MessagePackReader()
    this.writer = new MessagePackWriter(maxFrameLength)
    this.scratch = new Uint8Array(
      Math.min(maxFrameLength + this.lengthSize, 2048),
    )
    this.splitScratch = new Uint8Array(4)
    this.staged = new Uint8Array(0)
    this.measuredEntry = null
    this.measuredFast = false
    this.lastType = null
    this.lastTyped = null
    this.lastNameBytes = null
    this.lastNamed = null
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

    const reason = MessagePackProtocol.refusal(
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
    const reads = sender !== this.role
    const writes = sender === null || sender === this.role
    const reason = this.clash(name, type, reads, writes)
    if (reason !== null) throw new Error(reason)

    const nameBytes = MessagePackShape.encodeKey(name)
    const fast = MessagePackShape.of<P>(this.key, name, type)
    let prefixBytes: Uint8Array | null = null
    if (this.keyBytes !== null && nameBytes !== null && fast !== null) {
      if (fast.entries <= 15) {
        prefixBytes = new Uint8Array(
          1 + this.keyBytes.length + nameBytes.length,
        )
        prefixBytes[0] = 0x80 | fast.entries
        prefixBytes.set(this.keyBytes, 1)
        prefixBytes.set(nameBytes, 1 + this.keyBytes.length)
      } else if (fast.entries <= 0xffff) {
        prefixBytes = new Uint8Array(
          3 + this.keyBytes.length + nameBytes.length,
        )
        prefixBytes[0] = 0xde
        prefixBytes[1] = fast.entries >>> 8
        prefixBytes[2] = fast.entries & 0xff
        prefixBytes.set(this.keyBytes, 3)
        prefixBytes.set(nameBytes, 3 + this.keyBytes.length)
      }
    }

    const entry: Entry = {
      name,
      type,
      invalid: type.schema.invalid,
      nameBytes,
      prefixBytes,
      shape: TreeShape.of<P>(type, this.treeStyle, this.shapes),
      fast,
    }
    if (reads) {
      this.names.set(name, entry)
      this.noteInvalidOverride(entry.invalid)
    }

    if (writes) {
      this.types.set(type, entry)
      this.writeNames.set(name, type)
    }
    this.registered.push({ id: name, type, sender })

    return this
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public override describe(): ProtocolDescription {
    return SchemaDescriber.describeProtocol(
      'msgpack',
      this.role,
      this.maxFrameLength,
      this.handshake !== null,
      this.handoff !== null,
      this.calls !== null,
      this.registered,
    )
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
   * Adds the move and arrive packets under names of their own
   */
  protected override reserveMoves(): void {
    this.add<Move>('_move', Move, 'server').add<Arrive>(
      '_arrive',
      Arrive,
      'client',
    )
  }

  /**
   * Adds the RPC envelope packets under names of their own
   */
  protected override reserveRpc(): void {
    this.add<RpcRequest>('_req', RpcRequest).add<RpcReply>('_res', RpcReply)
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
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const fast = entry.fast
    if (fast !== null) {
      const bound = fast.bound(packet as object)
      if (bound >= 0 && bound <= 3 * this.maxFrameLength + 64) {
        const lengthSize = this.lengthSize
        const scratch = this.ensureScratch(lengthSize + bound)
        const size = fast.write(packet as object, scratch, lengthSize)
        if (size > this.maxFrameLength) {
          throw new EncoderError('Packet is too large')
        }

        this.putLength(scratch, 0, size)
        return MessagePackShape.copySlice(scratch, 0, lengthSize + size)
      }
    }

    this.fillEntry(entry, packet as object)
    const body = this.staged
    const bytes = new Uint8Array(this.lengthSize + body.length)
    this.putLength(bytes, 0, body.length)
    bytes.set(body, this.lengthSize)
    return bytes
  }

  /**
   * A packet's MessagePack without its length, or null for anything else
   * @param packet what's being sent
   */
  public message(packet: unknown): Uint8Array | null {
    const entry = this.entryOf(packet)
    if (entry === null) return null

    const fast = entry.fast
    if (fast !== null) {
      const bound = fast.bound(packet as object)
      if (bound >= 0 && bound <= 3 * this.maxFrameLength + 64) {
        const scratch = this.ensureScratch(bound)
        const size = fast.write(packet as object, scratch, 0)
        if (size > this.maxFrameLength) {
          throw new EncoderError('Packet is too large')
        }

        return MessagePackShape.copySlice(scratch, 0, size)
      }
    }

    this.fillEntry(entry, packet as object)
    return this.staged.slice()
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
    const entry = this.entryOf(packet)
    if (entry === null) return -1

    if (entry.fast !== null) {
      const bound = entry.fast.bound(packet as object)
      if (bound >= 0 && bound <= 3 * this.maxFrameLength + 64) {
        this.measuredEntry = entry
        this.measuredFast = true
        return this.lengthSize + bound
      }
    }

    this.measuredEntry = null
    this.measuredFast = false
    this.fillEntry(entry, packet as object)
    return this.lengthSize + this.staged.length
  }

  /**
   * Copies the packet measure just encoded into room made for it
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const lengthSize = this.lengthSize
    if (this.measuredFast && this.measuredEntry !== null) {
      const fast = this.measuredEntry.fast
      this.measuredEntry = null
      this.measuredFast = false
      if (fast === null) return -1

      const size = fast.write(packet as object, target, offset + lengthSize)
      if (size > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      this.putLength(target, offset, size)
      return lengthSize + size
    }

    const body = this.staged
    const size = body.length
    this.putLength(target, offset, size)
    target.set(body, offset + lengthSize)
    return lengthSize + size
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
      size = this.readLength(
        prefix.array,
        prefix.arrayOffset + prefix.readerIndex,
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

      size = this.readLength(scratch, 0)
    }

    if (size === 0 || size > this.maxFrameLength) return -1

    const frameLength = lengthSize + size
    return total < frameLength ? -1 : frameLength
  }

  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  public override decode(input: ByteBuf): object | null {
    this.clearFailurePolicy()
    const available = input.readableBytes
    const lengthSize = this.lengthSize
    if (available < lengthSize) return null

    const bytes = input.array
    const readerIndex = input.readerIndex
    const start = input.arrayOffset + readerIndex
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
    const start = this.lengthSize
    const end = bytes.length
    if (start >= end) return null

    const head = bytes[start] ?? 0
    let at: number
    if (head >= 0x81 && head <= 0x8f) {
      at = start + 1
    } else if (head === 0xde && start + 3 <= end) {
      const count = ((bytes[start + 1] ?? 0) << 8) | (bytes[start + 2] ?? 0)
      if (count === 0) return null

      at = start + 3
    } else if (head === 0xdf && start + 5 <= end) {
      const count =
        (((bytes[start + 1] ?? 0) << 24) |
          ((bytes[start + 2] ?? 0) << 16) |
          ((bytes[start + 3] ?? 0) << 8) |
          (bytes[start + 4] ?? 0)) >>>
        0
      if (count === 0) return null

      at = start + 5
    } else {
      return null
    }

    const keyEnd = MessagePackProtocol.matchKeyBytes(
      bytes,
      at,
      end,
      this.key,
      this.keyBytes,
    )
    if (keyEnd < 0 || keyEnd >= end) return null

    const name = MessagePackProtocol.readStringAt(bytes, keyEnd, end)
    if (name === null) return null

    return this.writeNames.get(name) ?? this.names.get(name)?.type ?? null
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
    this.clearFailurePolicy()
    const fast = this.tryFastRead(bytes, start, end)
    if (fast !== null) return fast

    const raw = this.reader.readRange(bytes, start, end)
    if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

    const name = raw[this.key]
    const entry = typeof name === 'string' ? this.names.get(name) : undefined
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    if (entry.invalid !== null) {
      try {
        return entry.shape.readPlain(raw, this.key)
      } catch (error) {
        this.markFailurePolicy(entry.invalid)
        throw error
      }
    }

    return entry.shape.readPlain(raw, this.key)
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

      const name = value[this.key]
      if (typeof name !== 'string') return null

      return this.names.get(name)?.invalid ?? null
    } catch {
      return null
    }
  }

  /**
   * Decodes a standard-order fixmap into a packet, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  private tryFastRead(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    const lastPrefix = this.lastNameBytes
    if (
      lastPrefix !== null &&
      start + lastPrefix.length <= end &&
      MessagePackProtocol.matches(bytes, start, lastPrefix)
    ) {
      return (
        this.lastNamed?.fast?.read(bytes, start + lastPrefix.length, end) ??
        null
      )
    }

    const keyBytes = this.keyBytes
    if (keyBytes === null || start >= end) return null

    const head = bytes[start] ?? 0
    let count: number
    let at: number
    if (head >= 0x81 && head <= 0x8f) {
      count = head & 0x0f
      at = start + 1
    } else if (head === 0xde && start + 3 <= end) {
      count = ((bytes[start + 1] ?? 0) << 8) | (bytes[start + 2] ?? 0)
      at = start + 3
    } else {
      return null
    }

    const keyLength = keyBytes.length
    if (at + keyLength > end) return null

    for (let index = 0; index < keyLength; index++) {
      if (bytes[at + index] !== keyBytes[index]) return null
    }

    at += keyLength
    if (at >= end) return null

    const nameHead = bytes[at] ?? 0
    if ((nameHead & 0xe0) !== 0xa0) return null

    const nameLength = nameHead & 0x1f
    const nameEnd = at + 1 + nameLength
    if (nameEnd > end) return null

    const name = MessagePackProtocol.utf8Slice.call(bytes, at + 1, nameEnd)
    const entry = this.names.get(name) ?? null
    const fast = entry?.fast ?? null
    if (entry === null || fast?.entries !== count) return null

    if (entry.prefixBytes !== null) {
      this.lastNameBytes = entry.prefixBytes
      this.lastNamed = entry
    }

    return fast.read(bytes, nameEnd, end)
  }

  /**
   * Offset just past a matching MessagePack key string, or -1
   * @param bytes encoded frame bytes
   * @param at starting offset of the key string
   * @param end frame end offset
   * @param key expected key string
   * @param keyBytes pre-encoded fixstr bytes for key, or null
   */
  private static matchKeyBytes(
    bytes: Uint8Array,
    at: number,
    end: number,
    key: string,
    keyBytes: Uint8Array | null,
  ): number {
    if (keyBytes !== null) {
      const length = keyBytes.length
      if (at + length > end) return -1

      return MessagePackProtocol.matches(bytes, at, keyBytes) ? at + length : -1
    }

    const head = bytes[at] ?? 0
    let length: number
    let start: number
    if ((head & 0xe0) === 0xa0) {
      length = head & 0x1f
      start = at + 1
    } else if (head === 0xd9 && at + 2 <= end) {
      length = bytes[at + 1] ?? 0
      start = at + 2
    } else if (head === 0xda && at + 3 <= end) {
      length = ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0)
      start = at + 3
    } else if (head === 0xdb && at + 5 <= end) {
      length =
        (((bytes[at + 1] ?? 0) << 24) |
          ((bytes[at + 2] ?? 0) << 16) |
          ((bytes[at + 3] ?? 0) << 8) |
          (bytes[at + 4] ?? 0)) >>>
        0
      start = at + 5
    } else {
      return -1
    }

    const finish = start + length
    if (finish > end) return -1

    return MessagePackProtocol.utf8Slice.call(bytes, start, finish) === key
      ? finish
      : -1
  }

  /**
   * Decodes one MessagePack string at an offset, or null
   * @param bytes encoded frame bytes
   * @param at starting offset of the string
   * @param end frame end offset
   */
  private static readStringAt(
    bytes: Uint8Array,
    at: number,
    end: number,
  ): string | null {
    const head = bytes[at] ?? 0
    let length: number
    let start: number
    if ((head & 0xe0) === 0xa0) {
      length = head & 0x1f
      start = at + 1
    } else if (head === 0xd9 && at + 2 <= end) {
      length = bytes[at + 1] ?? 0
      start = at + 2
    } else if (head === 0xda && at + 3 <= end) {
      length = ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0)
      start = at + 3
    } else if (head === 0xdb && at + 5 <= end) {
      length =
        (((bytes[at + 1] ?? 0) << 24) |
          ((bytes[at + 2] ?? 0) << 16) |
          ((bytes[at + 3] ?? 0) << 8) |
          (bytes[at + 4] ?? 0)) >>>
        0
      start = at + 5
    } else {
      return null
    }

    const finish = start + length
    if (finish > end) return null

    return MessagePackProtocol.utf8Slice.call(bytes, start, finish)
  }

  /**
   * Whether bytes at an offset equal a constant array
   * @param bytes backing array
   * @param at starting offset
   * @param expected bytes to match
   */
  private static matches(
    bytes: Uint8Array,
    at: number,
    expected: Uint8Array,
  ): boolean {
    for (let index = 0; index < expected.length; index++) {
      if (bytes[at + index] !== expected[index]) return false
    }

    return true
  }

  /**
   * Reads the frame length prefix at an offset
   * @param bytes source array
   * @param offset first byte of the length
   */
  private readLength(bytes: Uint8Array, offset: number): number {
    const lengthSize = this.lengthSize
    if (lengthSize === 1) return bytes[offset] ?? 0
    if (lengthSize === 2) {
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
   * Writes the frame length prefix at an offset
   * @param target destination array
   * @param offset first byte of the length
   * @param size body length in bytes
   */
  private putLength(target: Uint8Array, offset: number, size: number): void {
    const lengthSize = this.lengthSize
    if (lengthSize === 1) {
      target[offset] = size
      return
    }

    if (lengthSize === 2) {
      if (this.little) {
        target[offset] = size
        target[offset + 1] = size >>> 8
      } else {
        target[offset] = size >>> 8
        target[offset + 1] = size
      }

      return
    }

    if (this.little) {
      target[offset] = size
      target[offset + 1] = size >>> 8
      target[offset + 2] = size >>> 16
      target[offset + 3] = size >>> 24
      return
    }

    target[offset] = size >>> 24
    target[offset + 1] = size >>> 16
    target[offset + 2] = size >>> 8
    target[offset + 3] = size
  }

  /**
   * Reusable scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > MessagePackProtocol.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(
        MessagePackProtocol.maxScratch,
        Math.max(size, this.scratch.length * 2),
      ),
    )
    return this.scratch
  }

  /**
   * Entry a packet is sent under, or null
   * @param packet what's being sent
   */
  private entryOf(packet: unknown): Entry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastTyped

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastTyped = entry
    return entry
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
    unknownFields: UnknownFields,
  ): string | null {
    if (![1, 2, 4].includes(length)) return 'Length size is invalid'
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

  /**
   * Encodes a packet into the encoder's own bytes
   * @param entry the packet's registration
   * @param packet what's being sent
   */
  private fillEntry(entry: Entry, packet: object): void {
    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, target)

    const body = this.writer.write(target)
    if (body.length > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    this.staged = body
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
}
