import { DecoderError } from '@netifyjs/netify'
import { XML } from 'bun'

import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { Role } from '../../protocol/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { TextProtocol, type TextFraming } from '../../text/protocol/index.ts'
import { TreeShape, type TreeStyle } from '../../tree/index.ts'
import { XmlShape } from '../shape/index.ts'

/**
 * How an XML protocol frames its packets
 */
export type XmlOptions = TextFraming

/**
 * One packet the protocol knows
 */
type Entry = {
  /**
   * Its element name
   */
  readonly name: string

  /**
   * Its elements as plain values
   */
  readonly xml: XmlShape

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>
}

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
   * Doctypes, which could declare entities
   */
  private static readonly doctype: RegExp = /<!DOCTYPE/i

  /**
   * Packets by element name
   */
  private readonly names: Map<string, Entry>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * XML steps compiled so far, nested ones included
   */
  private readonly elements: Map<unknown, XmlShape>

  /**
   * Plain value steps compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * @param options framing
   */
  private constructor(options: XmlOptions) {
    super(options, 'null')

    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.elements = new Map<unknown, XmlShape>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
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
    this.add<Hello>('_hello', Hello, 'client')
      .add<Welcome>('_welcome', Welcome, 'server')
      .add<Refused>('_refused', Refused, 'server')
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

    const entry: Entry = {
      name,
      xml: XmlShape.of(type, this.elements),
      shape: TreeShape.of<P>(type, XmlProtocol.style, this.shapes),
    }
    if (reads) this.names.set(name, entry)
    if (writes) this.types.set(type, entry)

    return this
  }

  /**
   * Reads one packet's document
   * @param text the packet without its delimiter
   */
  protected parse(text: string): object {
    if (text.includes('<!') && XmlProtocol.doctype.test(text)) {
      throw new DecoderError('Doctype is not allowed')
    }

    let document: XML.Document
    try {
      document = XML.parse(text)
    } catch (cause) {
      throw new DecoderError('XML is invalid', { cause })
    }

    for (const name in document) {
      const entry = this.names.get(name)
      const root = document[name]
      if (entry === undefined || root === undefined) break

      return entry.shape.read(entry.xml.read(root))
    }

    throw new DecoderError('Packet is unknown')
  }

  /**
   * One packet's document, or null for anything else
   * @param packet what's being sent
   */
  protected format(packet: unknown): string | null {
    if (typeof packet !== 'object' || packet === null) return null

    const entry = this.types.get(packet.constructor)
    if (entry === undefined) return null

    const values: Record<string, unknown> = {}
    entry.shape.write(packet, values)

    return XmlShape.write(entry.name, values)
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
}
