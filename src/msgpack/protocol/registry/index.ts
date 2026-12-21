import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../../describe/index.ts'
import type { Role } from '../../../protocol/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import {
  TreeFields,
  TreeShape,
  type TreeStyle,
  type UnknownFields,
} from '../../../tree/index.ts'
import { ShapeBytes } from '../../shape/bytes/index.ts'
import { MessagePackShape } from '../../shape/codec/index.ts'
import type { MessagePackEntry } from '../entry/index.ts'
import { MessagePackHeader } from '../header/index.ts'

/**
 * Packet registration, lookup and description table for MessagePack
 * @class
 */
export class MessagePackRegistry {
  /**
   * 64 bit numbers as bigints and bytes as bytes
   */
  private static readonly style: TreeStyle = {
    text: false,
    bigints: true,
    bytes: true,
  }

  /**
   * Key naming each packet's type
   */
  public readonly key: string

  /**
   * Key pre-encoded as a MessagePack fixstr, or null
   */
  public readonly keyBytes: Uint8Array | null

  /**
   * Packets by name
   */
  public readonly names: Map<string, MessagePackEntry>

  /**
   * Which end this protocol represents
   */
  private readonly role: Role

  /**
   * Leaf and unknown-field decoding style for this protocol
   */
  private readonly treeStyle: TreeStyle

  /**
   * Outbound packet classes by wire name
   */
  private readonly writeNames: Map<string, unknown>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, MessagePackEntry>

  /**
   * Registered packet metadata in registration order
   */
  private readonly registered: RegisteredPacket[]

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Last packet class encoded, or null
   */
  private lastType: unknown

  /**
   * Entry for the last packet class encoded, or null
   */
  private lastTyped: MessagePackEntry | null

  /**
   * @param role which end this protocol represents
   * @param key key naming each packet's type
   * @param unknownFields policy for undeclared fields
   */
  public constructor(role: Role, key: string, unknownFields: UnknownFields) {
    this.role = role
    this.key = key
    this.treeStyle =
      unknownFields === 'strip'
        ? { ...MessagePackRegistry.style, unknownFields: 'strip' }
        : MessagePackRegistry.style
    this.keyBytes = ShapeBytes.encodeKey(key)
    this.names = new Map<string, MessagePackEntry>()
    this.writeNames = new Map<string, unknown>()
    this.types = new Map<unknown, MessagePackEntry>()
    this.registered = []
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.lastType = null
    this.lastTyped = null
  }

  /**
   * Registers a packet under its wire name
   * @param name its tag on the wire
   * @param type the packet class
   * @param sender the end that sends it, or null for both
   */
  public add<P extends object>(
    name: string,
    type: SchemaType<P>,
    sender: Role | null,
  ): MessagePackEntry {
    const reads = sender !== this.role
    const writes = sender === null || sender === this.role
    const reason = this.clash(name, type, reads, writes)
    if (reason !== null) throw new Error(reason)

    const nameBytes = ShapeBytes.encodeKey(name)
    const fast = MessagePackShape.of<P>(
      this.key,
      name,
      type,
      new TreeFields(this.treeStyle, this.shapes),
    )
    const prefixBytes =
      fast === null
        ? null
        : MessagePackHeader.buildPrefix(this.keyBytes, nameBytes, fast.entries)

    const entry: MessagePackEntry = {
      name,
      type,
      invalid: type.schema.invalid,
      nameBytes,
      prefixBytes,
      shape: TreeShape.of<P>(type, this.treeStyle, this.shapes),
      fast,
    }
    if (reads) this.names.set(name, entry)

    if (writes) {
      this.types.set(type, entry)
      this.writeNames.set(name, type)
    }

    this.registered.push({ id: name, type, sender })
    return entry
  }

  /**
   * Entry a packet is sent under, or null
   * @param packet what's being sent
   */
  public entryOf(packet: unknown): MessagePackEntry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastTyped

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastTyped = entry
    return entry
  }

  /**
   * Inbound packet entry by wire name, or undefined
   * @param name wire packet name
   */
  public readEntry(name: string): MessagePackEntry | undefined {
    return this.names.get(name)
  }

  /**
   * Packet class registered under a wire name, or null
   * @param name wire packet name
   */
  public typeForName(name: string): unknown {
    return this.writeNames.get(name) ?? this.names.get(name)?.type ?? null
  }

  /**
   * Structured introspection summary of the registered packets
   * @param maxFrameLength most bytes a packet takes
   * @param handshake whether handshake is active
   * @param handoff whether handoff is active
   * @param calls whether RPC calls are active
   */
  public describe(
    maxFrameLength: number,
    handshake: boolean,
    handoff: boolean,
    calls: boolean,
  ): ProtocolDescription {
    return SchemaDescriber.describeProtocol(
      'msgpack',
      this.role,
      maxFrameLength,
      handshake,
      handoff,
      calls,
      this.registered,
    )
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
