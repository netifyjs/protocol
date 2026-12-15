import type { Endian } from '@netifyjs/netify'

import type { FieldType } from '../../../field/base/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import type { SchemaEntry, SchemaType } from '../../../schema/index.ts'
import type { PacketReader } from '../../reader/index.ts'
import type { PacketWriter } from '../../writer/index.ts'
import type { Bound } from '../bound/index.ts'
import type { WireCache } from '../cache/index.ts'
import type { Decode } from '../decode/index.ts'
import { DirectBits } from '../direct/bits/index.ts'
import type { DirectRead } from '../direct/read/index.ts'
import { DirectReadCompiler } from '../direct/reader/index.ts'
import type { DirectWrite } from '../direct/write/index.ts'
import { DirectWriteCompiler } from '../direct/writer/index.ts'
import type { Encode } from '../encode/index.ts'
import { BinaryFieldEncoders } from '../encoders/index.ts'
import { BinaryFieldInspector } from '../inspect/index.ts'
import { BinaryShapePlan } from '../plan/index.ts'
import type { Read } from '../read/index.ts'
import { BinaryFieldReaders } from '../readers/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { Size } from '../size/index.ts'
import { BinaryFieldSizers } from '../sizers/index.ts'
import type { BinaryUnit } from '../unit/index.ts'
import type { Write } from '../write/index.ts'
import { BinaryFieldWriters } from '../writers/index.ts'

/**
 * A packet's schema turned into binary read and write steps
 * @class
 */
export class BinaryShape<P> implements BinaryUnit<P> {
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
   * Field names in wire order
   */
  private readonly names: string[]

  /**
   * How each field is read, in wire order
   */
  private readonly reads: Read[]

  /**
   * How each field is written, in wire order
   */
  private readonly writes: Write[]

  /**
   * How each validated field is written without re-running field checks
   */
  private readonly trustedWrites: Write[]

  /**
   * Bytes the fields of a fixed width take together
   */
  public fixed: number

  /**
   * Whether the packet has a static non-recursive wire size
   */
  public fixedOnly: boolean

  /**
   * Names of the fields whose size depends on their value
   */
  private readonly varied: string[]

  /**
   * Variable fields in the same order as varied
   */
  private readonly variedFields: FieldType<unknown>[]

  /**
   * Most bytes each of those takes
   */
  private readonly sizes: Size[]

  /**
   * Reads a whole packet, compiled once every field is in
   */
  private decoder: Decode<P>

  /**
   * Writes a whole packet, compiled once every field is in
   */
  private encoder: Encode

  /**
   * Bounds a whole packet, compiled once every field is in
   */
  private measurer: Bound

  /**
   * Whether bound always equals the exact encoded body size
   */
  public exact: boolean

  /**
   * Whether any top-level transform field caches wire values across bound and write
   */
  public hasCaches: boolean

  /**
   * Per-transform caches populated during bound and cleared after writing
   */
  private readonly caches: WireCache[]

  /**
   * Transform wire caches keyed by schema entry index
   */
  private readonly entryCaches: Map<number, WireCache>

  /**
   * @param type packet class it builds
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.names = []
    this.reads = []
    this.writes = []
    this.trustedWrites = []
    this.fixed = 0
    this.fixedOnly = false
    this.varied = []
    this.variedFields = []
    this.sizes = []
    this.decoder = BinaryShape.unready
    this.encoder = BinaryShape.unready
    this.measurer = BinaryShape.unready
    this.exact = true
    this.hasCaches = false
    this.caches = []
    this.entryCaches = new Map<number, WireCache>()
  }

  /**
   * Clears cached transform wire values
   */
  public clearCaches(): void {
    for (const cache of this.caches) {
      cache.has = false
      cache.input = undefined
      cache.wire = undefined
    }
  }

  /**
   * Compiles a packet class and every packet nested in it
   * @param type packet class
   * @param known shapes compiled so far
   */
  public static of<P>(
    type: SchemaType<P>,
    known: Map<unknown, BinaryShape<unknown>> = new Map<
      unknown,
      BinaryShape<unknown>
    >(),
  ): BinaryShape<P> {
    const found = known.get(type)
    if (found !== undefined) return found as BinaryShape<P>

    const shape = new BinaryShape<P>(type)
    known.set(type, shape)

    const resolve: ShapeResolver = (
      nested: SchemaType<unknown>,
    ): BinaryUnit<unknown> => BinaryShape.of<unknown>(nested, known)

    for (let index = 0; index < type.schema.entries.length; index++) {
      const entry = type.schema.entries[index]
      if (entry !== undefined) shape.compile(index, entry, resolve)
    }

    shape.seal(resolve)
    return shape
  }

  /**
   * Most bytes a packet's fields can take, Infinity if a custom field can't say
   * @param packet instance being sent
   */
  public bound(packet: object): number {
    return this.measurer(packet)
  }

  /**
   * Why a packet can't go on a binary wire, or null
   * @param type packet class
   */
  public static refusal(type: SchemaType<unknown>): string | null {
    return BinaryFieldInspector.refusal(type)
  }

  /**
   * Reads a whole packet, checking every rule
   * @param reader positioned at the packet's first field
   */
  public read(reader: PacketReader): P {
    return this.decoder(reader)
  }

  /**
   * Writes a whole packet, refusing values that break a rule
   * @param packet instance being sent
   * @param writer where it goes
   */
  public write(packet: object, writer: PacketWriter): void {
    this.encoder(packet, writer)
  }

  /**
   * Reads a single field by schema index, checking its rules
   * @param index field position in schema order
   * @param reader positioned at the field bytes
   */
  public readField(index: number, reader: PacketReader): unknown {
    const read = this.reads[index]
    if (read === undefined) throw new RangeError('Field index is out of range')

    return read(reader)
  }

  /**
   * Writes a single field by schema index, checking its rules
   * @param index field position in schema order
   * @param value field value to encode
   * @param writer where the bytes go
   */
  public writeField(index: number, value: unknown, writer: PacketWriter): void {
    const write = this.writes[index]
    if (write === undefined) throw new RangeError('Field index is out of range')

    write(value, writer)
  }

  /**
   * Writes a single validated field by schema index without re-running field checks
   * @param index field position in schema order
   * @param value validated field value to encode
   * @param writer where the bytes go
   */
  public writeFieldTrusted(
    index: number,
    value: unknown,
    writer: PacketWriter,
  ): void {
    const write = this.trustedWrites[index]
    if (write === undefined) throw new RangeError('Field index is out of range')

    write(value, writer)
  }

  /**
   * Copies raw bytes out of an incoming frame
   * @param bytes backing array
   * @param start first byte
   * @param size byte count
   */
  public static copySlice(
    bytes: Uint8Array,
    start: number,
    size: number,
  ): Uint8Array {
    return DirectBits.copySlice(bytes, start, size)
  }

  /**
   * Compiles a direct byte reader for supported schemas, or null
   * @param endian byte order of every number
   */
  public compileFastRead(endian: Endian): DirectRead<P> | null {
    return DirectReadCompiler.compile<P>(this.type, endian)
  }

  /**
   * Compiles a direct framed byte writer for supported schemas, or null
   * @param endian byte order of every number
   * @param lengthSize bytes in the frame length prefix
   * @param opcodeSize bytes in the opcode
   * @param opcode packet opcode on the wire
   * @param maxFrameLength largest frame body allowed
   * @param maxDecompressedBytes largest uncompressed payload allowed for compressed framing, or null
   */
  public compileFastWrite(
    endian: Endian,
    lengthSize: 1 | 2 | 4,
    opcodeSize: 1 | 2,
    opcode: number,
    maxFrameLength: number,
    maxDecompressedBytes: number | null = null,
  ): DirectWrite | null {
    return DirectWriteCompiler.compile(
      this.type,
      endian,
      lengthSize,
      opcodeSize,
      opcode,
      maxFrameLength,
      maxDecompressedBytes,
      this.entryCaches,
    )
  }

  /**
   * Adds one field's steps
   * @param index field position in schema order
   * @param entry field and its name
   * @param resolve nested shape compiler
   */
  private compile(
    index: number,
    entry: SchemaEntry,
    resolve: ShapeResolver,
  ): void {
    const cache: WireCache | null = TransformField.is(entry.field)
      ? { has: false, input: undefined, wire: undefined }
      : null
    const size = BinaryFieldSizers.compile(entry.field, resolve, cache)
    const activeCache =
      cache !== null && typeof size !== 'number' ? cache : null
    if (activeCache !== null) {
      this.caches.push(activeCache)
      this.entryCaches.set(index, activeCache)
      this.hasCaches = true
    }

    const plain = BinaryFieldEncoders.plain(entry.field, resolve)
    this.names.push(entry.name)
    this.reads.push(BinaryFieldReaders.compile(entry.field, resolve))
    this.writes.push(
      BinaryFieldWriters.compile(entry.field, resolve, activeCache, plain),
    )
    this.trustedWrites.push(plain)

    if (
      this.exact &&
      !BinaryFieldInspector.exact(entry.field, new Set<unknown>([this.type]))
    ) {
      this.exact = false
    }

    if (typeof size === 'number') {
      this.fixed += size
      return
    }

    this.varied.push(entry.name)
    this.variedFields.push(entry.field)
    this.sizes.push(size)
  }

  /**
   * Compiles the read, write and size steps into one function each
   * @param resolve nested shape compiler
   */
  private seal(resolve: ShapeResolver): void {
    this.fixedOnly = this.varied.length === 0 && Number.isFinite(this.fixed)
    this.decoder = BinaryShapePlan.compileDecode<P>(
      this.type,
      this.names,
      this.reads,
    )
    this.encoder = BinaryShapePlan.compileEncode(
      this.type,
      this.names,
      this.writes,
    )
    this.measurer = BinaryShapePlan.compileBound(
      this.fixed,
      this.varied,
      this.variedFields,
      this.sizes,
      resolve,
    )
  }
}
