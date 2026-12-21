import type { SchemaEntry, SchemaType } from '../../../schema/index.ts'
import { TreeBytes } from '../bytes/index.ts'
import { TreeCompiler } from '../compiler/index.ts'
import { TreeLeaves } from '../leaves/index.ts'
import type { TreeNode } from '../node/index.ts'
import type { TreeRead } from '../read/index.ts'
import { TreeReader } from '../reader/index.ts'
import type { TreeResolver } from '../resolver/index.ts'
import type { TreeStyle } from '../style/index.ts'
import type { TreeWrite } from '../write/index.ts'
import { TreeWriter } from '../writer/index.ts'

/**
 * Reads a whole packet off a plain object
 */
type Decode<P> = (raw: unknown, skip: string | null) => P

/**
 * Writes a whole packet onto a plain object
 */
type Encode = (packet: object, target: Record<string, unknown>) => void

/**
 * A packet's schema turned into steps between plain values and packets
 * @class
 */
export class TreeShape<P> {
  /**
   * Stands in for the compiled steps while a packet that holds itself is built
   */
  private static readonly unready = (): never => {
    throw new Error('Shape is still being built')
  }

  /**
   * The packet class it builds
   */
  private readonly type: SchemaType<P>

  /**
   * Field names in schema order
   */
  private readonly names: string[]

  /**
   * Whether each field may be left out
   */
  private readonly optional: boolean[]

  /**
   * Whether each field's name is also on every object's prototype
   */
  private readonly inherited: boolean[]

  /**
   * How each field is read
   */
  private readonly reads: TreeRead[]

  /**
   * How each field is written
   */
  private readonly writes: TreeWrite[]

  /**
   * Reads a whole packet, compiled once every field is in
   */
  private decoder: Decode<P>

  /**
   * Reads a whole packet off an object already known to be plain
   */
  private plainDecoder: Decode<P>

  /**
   * Writes a whole packet, compiled once every field is in
   */
  private encoder: Encode

  /**
   * @param type the packet class it builds
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.names = []
    this.optional = []
    this.inherited = []
    this.reads = []
    this.writes = []
    this.decoder = TreeShape.unready
    this.plainDecoder = TreeShape.unready
    this.encoder = TreeShape.unready
  }

  /**
   * Compiles a packet class and every packet nested in it
   * @param type the packet class
   * @param style how leaves look
   * @param known shapes compiled so far, for packets that hold themselves
   */
  public static of<P>(
    type: SchemaType<P>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>> = new Map<
      unknown,
      TreeShape<unknown>
    >(),
  ): TreeShape<P> {
    const found = known.get(type)
    if (found !== undefined) return found as TreeShape<P>

    const shape = new TreeShape<P>(type)
    known.set(type, shape)

    const resolve: TreeResolver = (
      nested: SchemaType<unknown>,
      nestedStyle: TreeStyle,
    ): TreeNode => TreeShape.of<unknown>(nested, nestedStyle, known)

    for (const entry of type.schema.entries) {
      shape.compile(entry, style, resolve)
    }

    shape.seal(style)
    return shape
  }

  /**
   * Whether a value is a plain object a format handed back
   * @param raw anything parsed off the wire
   */
  public static plain(raw: unknown): raw is Record<string, unknown> {
    return TreeLeaves.plain(raw)
  }

  /**
   * Encodes bytes as standard base64 text
   * @param bytes raw bytes to encode
   */
  public static toBase64(bytes: Uint8Array): string {
    return TreeBytes.encode(bytes)
  }

  /**
   * Reads a whole packet, checking every rule and refusing strangers
   * @param raw a plain object off the wire
   * @param skip a key the format uses itself, or null
   */
  public read(raw: unknown, skip: string | null = null): P {
    return this.decoder(raw, skip)
  }

  /**
   * Reads a whole packet off an object already checked to be plain
   * @param raw a plain object off the wire
   * @param skip a key the format uses itself, or null
   */
  public readPlain(
    raw: Readonly<Record<string, unknown>>,
    skip: string | null = null,
  ): P {
    return this.plainDecoder(raw, skip)
  }

  /**
   * Writes a whole packet's fields onto a plain object, refusing values that break a rule
   * @param packet what's being sent
   * @param target where the fields go
   */
  public write(packet: object, target: Record<string, unknown>): void {
    this.encoder(packet, target)
  }

  /**
   * Adds one field's steps
   * @param entry the field and its name
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  private compile(
    entry: SchemaEntry,
    style: TreeStyle,
    resolve: TreeResolver,
  ): void {
    this.names.push(entry.name)
    this.optional.push(
      entry.field.kind === 'optional' || entry.field.kind === 'default',
    )
    this.inherited.push(entry.name in Object.prototype)
    this.reads.push(TreeReader.read(entry.field, style, resolve))
    this.writes.push(TreeWriter.write(entry.field, style, resolve))
  }

  /**
   * Compiles the read and write steps into one function each
   * @param style how leaves look
   */
  private seal(style: TreeStyle): void {
    const compiled = TreeCompiler.build<P>(
      this.type,
      this.names,
      this.optional,
      this.inherited,
      this.reads,
      this.writes,
      style,
    )

    this.decoder = compiled.decoder
    this.plainDecoder = compiled.plainDecoder
    this.encoder = compiled.encoder
  }
}
