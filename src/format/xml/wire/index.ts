import {
  DecoderError,
  Runtime,
  type RuntimeXmlDocument,
} from '@netifyjs/netify'

import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../../describe/index.ts'
import { ControlPackets, type ControlPacket } from '../../../control/index.ts'
import type { InvalidOptions } from '../../../protocol/invalid/index.ts'
import type { Role } from '../../../protocol/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { TextProtocol, type TextFraming } from '../../text/protocol/index.ts'
import { TreeFields, TreeShape, type TreeStyle } from '../../tree/index.ts'
import { XmlShape } from '../shape/index.ts'
import { XmlReadCompiler } from '../reader/compiler/index.ts'
import { XmlWriteCompiler } from '../writer/compiler/index.ts'
import { XmlDirect, type XmlEntry } from '../direct/index.ts'
import { XmlElementReader } from '../element/reader/index.ts'
import { XmlElementWriter } from '../element/writer/index.ts'
import { XmlScanner } from '../scanner/index.ts'

/**
 * How an XML protocol frames its packets
 */
export type XmlOptions = TextFraming

/**
 * XML documents named after their packet, null ended on streams by default
 * @class
 */
export class XmlProtocol extends TextProtocol {
  /**
   * Every leaf as text
   */
  private static readonly style: TreeStyle = {
    text: true,
    bigints: false,
    bytes: false,
  }

  /**
   * Packets by element name
   */
  private readonly names: Map<string, XmlEntry>

  /**
   * Outbound packet classes by element name
   */
  private readonly writeNames: Map<string, unknown>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, XmlEntry>

  /**
   * Registered packet metadata in registration order
   */
  private readonly registered: RegisteredPacket[]

  /**
   * XML steps compiled so far, nested ones included
   */
  private readonly elements: Map<unknown, XmlShape>

  /**
   * Plain value steps compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Direct byte encoding state and scratch storage
   */
  private readonly direct: XmlDirect

  /**
   * Last element name parsed, or null
   */
  private lastName: string | null

  /**
   * Entry for the last element name parsed, or null
   */
  private lastNamed: XmlEntry | null

  /**
   * Opening tag bytes of the last packet read off raw bytes, or null
   */
  private lastOpenBytes: Uint8Array | null

  /**
   * Entry for the last packet read off raw bytes, or null
   */
  private lastFastNamed: XmlEntry | null

  /**
   * Last packet class formatted, or null
   */
  private lastType: unknown

  /**
   * Entry for the last packet class formatted, or null
   */
  private lastTyped: XmlEntry | null

  /**
   * Readable entries by 32-bit FNV-1a ASCII tag name hash, null on collision
   */
  private readonly byHash: Map<number, XmlEntry | null>

  /**
   * @param options framing
   */
  private constructor(options: XmlOptions) {
    super(options, 'null')

    this.names = new Map<string, XmlEntry>()
    this.writeNames = new Map<string, unknown>()
    this.types = new Map<unknown, XmlEntry>()
    this.registered = []
    this.elements = new Map<unknown, XmlShape>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.direct = new XmlDirect(this.maxFrameLength)
    this.lastName = null
    this.lastNamed = null
    this.lastOpenBytes = null
    this.lastFastNamed = null
    this.lastType = null
    this.lastTyped = null
    this.byHash = new Map<number, XmlEntry | null>()
  }

  /**
   * A protocol with no packets yet
   * @param options framing
   */
  public static of(options: XmlOptions = {}): XmlProtocol {
    return new XmlProtocol(options)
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
   * Adds a packet under its element name
   * @param name its element on the wire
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

    const xml = XmlShape.of(type, this.elements)
    const shape = TreeShape.of<P>(type, XmlProtocol.style, this.shapes)
    const fields = new TreeFields(XmlProtocol.style, this.shapes)
    const entry: XmlEntry = {
      name,
      type,
      invalid: type.schema.invalid,
      openBytes: XmlScanner.textEncoder.encode(`<${name}>`),
      xml,
      shape,
      fastRead: reads ? XmlReadCompiler.compile<P>(name, type, fields) : null,
      fastBytes: writes
        ? XmlWriteCompiler.compile<P>(name, this.delimiter, type, fields)
        : null,
      read: reads ? XmlElementReader.compile<P>(type) : null,
      write: writes ? XmlElementWriter.compile<P>(name, type) : null,
    }
    if (reads) {
      this.names.set(name, entry)
      this.indexHash(entry)
      this.noteInvalidOverride(entry.invalid)
      if (entry.fastRead !== null) this.hasFastRead = true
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
    return SchemaDescriber.describeProtocol('xml', this, this.registered)
  }

  /**
   * The bytes a packet takes on a stream, delimiter included, or null
   * @param packet what's being sent
   */
  public override encode(packet: unknown): Uint8Array | null {
    const fast = this.direct.encode(packet, this.entryForWrite(packet))
    if (fast !== null) return fast

    return super.encode(packet)
  }

  /**
   * A packet's XML bytes without its delimiter, or null
   * @param packet what's being sent
   */
  public override encodeBody(packet: unknown): Uint8Array | null {
    const fast = this.direct.encodeBody(packet, this.entryForWrite(packet))
    if (fast !== null) return fast

    return super.encodeBody(packet)
  }

  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  public override measure(packet: unknown): number {
    const room = this.direct.measure(packet, this.entryForWrite(packet))
    if (room >= 0) return room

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
    const written = this.direct.write(packet, target, offset)
    if (written !== null) return written

    return super.write(packet, target, offset)
  }

  /**
   * Packet class read from the XML root element name without parsing fields, or null
   * @param bytes encoded wire frame
   */
  public override packetType(bytes: Uint8Array): unknown {
    const name = XmlScanner.rootName(bytes)
    if (name === null) return null

    return this.writeNames.get(name) ?? this.names.get(name)?.type ?? null
  }

  /**
   * Reads a canonical XML packet straight off raw bytes, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  protected override parseBytes(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    if (start >= end || bytes[start] !== 0x3c) return null

    const lastOpen = this.lastOpenBytes
    let at: number
    let entry: XmlEntry | null
    if (
      lastOpen !== null &&
      start + lastOpen.length < end &&
      XmlScanner.matches(bytes, start, lastOpen)
    ) {
      entry = this.lastFastNamed
      at = start + lastOpen.length
    } else {
      let close = start + 1
      let hash = 0x811c9dc5
      let ascii = true
      while (close < end) {
        const byte = bytes[close] ?? 0
        if (byte === 0x3e) break
        if (
          byte <= 0x20 ||
          byte === 0x2f ||
          byte === 0x3c ||
          byte === 0x21 ||
          byte === 0x3f
        ) {
          return null
        }

        if (byte >= 0x80) ascii = false
        else hash = Math.imul(hash ^ byte, 0x01000193)

        close += 1
      }

      if (close >= end || close === start + 1) return null

      entry = null
      if (ascii) {
        const candidate = this.byHash.get(hash >>> 0)
        if (
          candidate !== undefined &&
          candidate !== null &&
          start + candidate.openBytes.length === close + 1 &&
          XmlScanner.matches(bytes, start, candidate.openBytes)
        ) {
          entry = candidate
        }
      }

      if (entry === null) {
        const name = XmlProtocol.runtimeBytes.utf8Slice(bytes, start + 1, close)
        entry = this.names.get(name) ?? null
      }

      if (entry !== null) {
        this.lastOpenBytes = entry.openBytes
        this.lastFastNamed = entry
      }

      at = close + 1
    }

    const fast = entry?.fastRead ?? null
    if (fast === null) return null

    return fast(bytes, at, end)
  }

  /**
   * Reads one packet's document
   * @param text the packet without its delimiter
   */
  protected parse(text: string): object {
    if (XmlScanner.hasDoctype(text)) {
      throw new DecoderError('Doctype is not allowed')
    }

    XmlScanner.checkDepth(text)

    let document: RuntimeXmlDocument
    try {
      document = Runtime.current.parseXml(text)
    } catch (cause) {
      throw new DecoderError('XML is invalid', { cause })
    }

    for (const name in document) {
      let entry: XmlEntry | null
      if (name === this.lastName) {
        entry = this.lastNamed
      } else {
        entry = this.names.get(name) ?? null
        this.lastName = name
        this.lastNamed = entry
      }

      const root = document[name]
      if (entry === null || root === undefined) break

      if (entry.invalid !== null) {
        try {
          if (entry.read !== null) return entry.read(root)

          return entry.shape.readPlain(entry.xml.read(root))
        } catch (error) {
          this.noteFailure(error, entry.invalid)
          throw error
        }
      }

      if (entry.read !== null) return entry.read(root)

      return entry.shape.readPlain(entry.xml.read(root))
    }

    throw new DecoderError('Packet is unknown')
  }

  /**
   * Resolves a packet's invalid-packet override from raw XML bytes, or null
   * @param raw offending frame bytes
   */
  protected override packetInvalid(raw: Uint8Array): InvalidOptions | null {
    const name = XmlScanner.invalidName(raw)
    if (name === null) return null

    return this.names.get(name)?.invalid ?? null
  }

  /**
   * One packet's document, or null for anything else
   * @param packet what's being sent
   */
  protected format(packet: unknown): string | null {
    const entry = this.entryForWrite(packet)
    if (entry === null) return null
    if (entry.write !== null) return entry.write(packet as object)

    const fast = this.direct.format(packet, entry)
    if (fast !== null) return fast

    const values: Record<string, unknown> = {}
    entry.shape.write(packet as object, values)

    return XmlShape.write(entry.name, values)
  }

  /**
   * Entry a packet is written under, or null
   * @param packet what's being sent
   */
  private entryForWrite(packet: unknown): XmlEntry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastTyped

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastTyped = entry
    return entry
  }

  /**
   * Why a packet can't go under a name, or null
   * @param name its element on the wire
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
    if (!XmlShape.valid(name)) return 'Name is invalid'
    if (reads && this.names.has(name)) return 'Name is taken'
    if (writes && this.types.has(type)) return 'Packet is already added'

    return null
  }

  /**
   * Indexes a readable packet entry by its raw ASCII element name hash
   * @param entry registered packet entry
   */
  private indexHash(entry: XmlEntry): void {
    const openBytes = entry.openBytes
    const finish = openBytes.length - 1
    if (finish <= 1) return

    let hash = 0x811c9dc5
    for (let index = 1; index < finish; index++) {
      const byte = openBytes[index] ?? 0
      if (byte >= 0x80) return

      hash = Math.imul(hash ^ byte, 0x01000193)
    }

    const key = hash >>> 0
    if (this.byHash.has(key)) {
      this.byHash.set(key, null)
      return
    }

    this.byHash.set(key, entry)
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
