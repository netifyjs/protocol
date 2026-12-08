import { DecoderError } from '@netifyjs/netify'

import { Hello, Refused, Welcome } from '../handshake/packets/index.ts'
import type { Role } from '../protocol/index.ts'
import type { SchemaType } from '../schema/index.ts'
import { TextProtocol, type TextFraming } from '../text/protocol/index.ts'
import { TreeShape, type TreeStyle } from '../tree/index.ts'

/**
 * How a JSON protocol frames and tags its packets
 */
export type JsonOptions = TextFraming & {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string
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
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>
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
   * Property naming each packet's type
   */
  private readonly key: string

  /**
   * Packets by name
   */
  private readonly names: Map<string, Entry>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * @param options framing and tag
   * @param key property naming each packet's type
   */
  private constructor(options: JsonOptions, key: string) {
    super(options, 'line')

    this.key = key
    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
  }

  /**
   * A protocol with no packets yet
   * @param options framing and tag
   */
  public static of(options: JsonOptions = {}): JsonProtocol {
    const key = options.key ?? 'type'
    if (key.length === 0 || key === '__proto__') {
      throw new Error('Key is invalid')
    }

    return new JsonProtocol(options, key)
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

    const entry: Entry = {
      name,
      shape: TreeShape.of<P>(type, JsonProtocol.style, this.shapes),
    }
    if (reads) this.names.set(name, entry)
    if (writes) this.types.set(type, entry)

    return this
  }

  /**
   * Reads one packet's JSON
   * @param text the packet without its delimiter
   */
  protected parse(text: string): object {
    const raw: unknown = JSON.parse(text)
    if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

    const name = raw[this.key]
    const entry = typeof name === 'string' ? this.names.get(name) : undefined
    if (entry === undefined) throw new DecoderError('Packet is unknown')

    return entry.shape.read(raw, this.key)
  }

  /**
   * One packet's JSON, or null for anything else
   * @param packet what's being sent
   */
  protected format(packet: unknown): string | null {
    if (typeof packet !== 'object' || packet === null) return null

    const entry = this.types.get(packet.constructor)
    if (entry === undefined) return null

    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, target)
    return JSON.stringify(target)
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
