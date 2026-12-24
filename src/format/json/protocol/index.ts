import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import {
  SchemaDescriber,
  type ProtocolDescription,
} from '../../../describe/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import { ControlPackets, type ControlPacket } from '../../../control/index.ts'
import type { InvalidOptions } from '../../../protocol/invalid/index.ts'
import type { Role } from '../../../protocol/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { TextProtocol, type TextFraming } from '../../text/protocol/index.ts'
import type { TreeStyle, UnknownFields } from '../../tree/index.ts'
import { type JsonEntry, JsonTable } from '../table/index.ts'
import { JsonWire } from '../wire/index.ts'

/**
 * How a JSON protocol frames and tags its packets
 */
export type JsonOptions = TextFraming & {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields
}

/**
 * JSON objects tagged with their packet's name, one per line or text message
 * @class
 */
export class JsonProtocol extends TextProtocol {
  /**
   * 64 bit numbers as decimal strings and bytes as base64
   */
  private static readonly style: TreeStyle = {
    text: false,
    bigints: false,
    bytes: false,
  }

  /**
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Property naming each packet's type
   */
  private readonly key: string

  /**
   * Packet registry and cached lookup table
   */
  private readonly table: JsonTable

  /**
   * Entry found by the last direct measure, or null
   */
  private measuredEntry: JsonEntry | null

  /**
   * Reusable scratch buffer for direct encode calls
   */
  private scratch: Uint8Array

  /**
   * Packet whose last direct write declined, or null
   */
  private bypassFor: unknown

  /**
   * @param options framing and tag
   * @param key property naming each packet's type
   * @param unknownFields policy for undeclared fields during decode
   */
  private constructor(
    options: JsonOptions,
    key: string,
    unknownFields: UnknownFields,
  ) {
    super(options, 'line')

    const treeStyle: TreeStyle =
      unknownFields === 'strip'
        ? { ...JsonProtocol.style, unknownFields: 'strip' }
        : JsonProtocol.style

    this.key = key
    this.table = new JsonTable(
      key,
      this.delimiter,
      treeStyle,
      JsonProtocol.runtimeBytes,
    )
    this.measuredEntry = null
    this.scratch = new Uint8Array(512)
    this.bypassFor = null
  }

  /**
   * A protocol with no packets yet
   * @param options framing and tag
   */
  public static of(options: JsonOptions = {}): JsonProtocol {
    const key = options.key ?? 'type'
    if (
      key.length === 0 ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      throw new Error('Key is invalid')
    }

    const unknownFields = options.unknownFields ?? 'reject'
    if (!['reject', 'strip'].includes(unknownFields)) {
      throw new Error('Unknown fields policy is invalid')
    }

    return new JsonProtocol(options, key, unknownFields)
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
   * Adds the RPC envelope packets under names of their own
   */
  protected override reserveRpc(): void {
    this.addControl(ControlPackets.rpc)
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
    const entry = this.table.add<P>(name, type, sender, reads, writes)
    if (reads) {
      this.noteInvalidOverride(entry.invalid)
      if (entry.fastRead !== null) this.hasFastRead = true
    }

    return this
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public override describe(): ProtocolDescription {
    return SchemaDescriber.describeProtocol('json', this, this.table.registered)
  }

  /**
   * The bytes a packet takes on a stream, delimiter included, or null
   * @param packet what's being sent
   */
  public override encode(packet: unknown): Uint8Array | null {
    const bypassed = this.bypassFor === packet
    this.bypassFor = null
    if (!bypassed) {
      const fast = this.encodeFast(packet, false)
      if (fast !== null) return fast
    }

    return super.encode(packet)
  }

  /**
   * A packet's JSON bytes without its delimiter, or null
   * @param packet what's being sent
   */
  public override encodeBody(packet: unknown): Uint8Array | null {
    const fast = this.encodeFast(packet, true)
    if (fast !== null) return fast

    return super.encodeBody(packet)
  }

  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  public override measure(packet: unknown): number {
    const bypassed = this.bypassFor === packet
    this.bypassFor = null
    if (!bypassed) {
      const entry = this.table.forWrite(packet)
      const fast = entry?.fastBytes ?? null
      if (fast !== null) {
        const room =
          fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet as object)
        if (room >= 0 && room <= 3 * this.maxFrameLength + 64) {
          this.measuredEntry = entry
          return room
        }
      }
    }

    this.measuredEntry = null
    return super.measure(packet)
  }

  /**
   * Writes a packet and its delimiter straight into a byte array, or -1
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public override write(
    packet: unknown,
    target: Uint8Array,
    offset: number,
  ): number {
    const entry = this.measuredEntry
    this.measuredEntry = null
    const fast = entry?.fastBytes ?? null
    if (fast !== null) {
      const written = fast.write(packet as object, target, offset)
      if (written < 0) {
        this.bypassFor = packet
        return -1
      }

      if (written - 1 > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      return written
    }

    return super.write(packet, target, offset)
  }

  /**
   * Packet class read from the JSON type property without parsing fields, or null
   * @param bytes encoded wire frame
   */
  public override packetType(bytes: Uint8Array): unknown {
    return this.table.packetType(bytes)
  }

  /**
   * Reads a canonical JSON packet straight off raw bytes, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  protected override parseBytes(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    return this.table.parseBytes(bytes, start, end)
  }

  /**
   * Reads one packet's JSON
   * @param text the packet without its delimiter
   */
  protected parse(text: string): object {
    JsonField.scan(text, JsonWire.deepest, 'Packet is too deep')

    const raw: unknown = JSON.parse(text)
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new DecoderError('Packet is invalid')
    }

    const record = raw as Record<string, unknown>
    const name = record[this.key]
    if (typeof name !== 'string') throw new DecoderError('Packet is unknown')

    const entry = this.table.forRead(name)
    if (entry === null) throw new DecoderError('Packet is unknown')

    if (entry.invalid !== null) {
      try {
        return entry.shape.readPlain(record, this.key)
      } catch (error) {
        this.noteFailure(error, entry.invalid)
        throw error
      }
    }

    return entry.shape.readPlain(record, this.key)
  }

  /**
   * Resolves a packet's invalid-packet override from raw JSON bytes, or null
   * @param raw offending frame bytes
   */
  protected override packetInvalid(raw: Uint8Array): InvalidOptions | null {
    try {
      const text = JsonProtocol.runtimeBytes
        .utf8Slice(raw, 0, raw.length)
        .trim()
      JsonField.scan(text, JsonWire.deepest, 'Packet is too deep')

      const parsed: unknown = JSON.parse(text)
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        return null
      }

      const name = (parsed as Record<string, unknown>)[this.key]
      if (typeof name !== 'string') return null

      return this.table.forInvalid(name)
    } catch {
      return null
    }
  }

  /**
   * One packet's JSON, or null for anything else
   * @param packet what's being sent
   */
  protected format(packet: unknown): string | null {
    const entry = this.table.forWrite(packet)
    if (entry === null) return null
    if (entry.write !== null) return entry.write(packet as object)

    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet as object, target)
    return JSON.stringify(target)
  }

  /**
   * Encodes a packet directly through its compiled byte writer, or null
   * @param packet what's being sent
   * @param stripDelimiter whether to omit the trailing frame delimiter
   */
  private encodeFast(
    packet: unknown,
    stripDelimiter: boolean,
  ): Uint8Array | null {
    const entry = this.table.forWrite(packet)
    const fast = entry?.fastBytes ?? null
    if (fast === null) return null

    const room =
      fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet as object)
    if (room < 0 || room > 3 * this.maxFrameLength + 64) return null

    const scratch = this.ensureScratch(room)
    const written = fast.write(packet as object, scratch, 0)
    if (stripDelimiter ? written <= 0 : written < 0) return null

    const bodySize = written - 1
    if (bodySize > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    const size = stripDelimiter ? bodySize : written
    if (size > JsonProtocol.smallCopy) return scratch.slice(0, size)

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(scratch, 0, copy, 0, size)
    return copy
  }

  /**
   * Scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > JsonProtocol.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(
        JsonProtocol.maxScratch,
        Math.max(size, this.scratch.length * 2),
      ),
    )
    return this.scratch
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
