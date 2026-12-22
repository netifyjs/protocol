import type { Endian } from '@netifyjs/netify'

import { BinaryFieldInspector } from '../../../bytes/inspect/index.ts'
import type { Read } from '../../../bytes/read/index.ts'
import { BinaryFieldReaders } from '../../../bytes/readers/index.ts'
import { BinaryTraits } from '../../../bytes/traits/index.ts'
import type { Write } from '../../../bytes/write/index.ts'
import { BinaryFieldWriters } from '../../../bytes/writers/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import type { SchemaEntry, SchemaType } from '../../../../schema/index.ts'
import { Stash } from '../../../stash/index.ts'
import type { PacketReader } from '../../reader/index.ts'
import type { PacketWriter } from '../../writer/index.ts'
import type { Bound } from '../bound/index.ts'
import { BinaryCarry } from '../carry/index.ts'
import type { Decode } from '../decode/index.ts'
import { DirectBits } from '../direct/bits/index.ts'
import type { DirectRead } from '../direct/read/index.ts'
import { DirectReadCompiler } from '../direct/reader/index.ts'
import type { DirectWrite } from '../direct/write/index.ts'
import { DirectWriteCompiler } from '../direct/writer/index.ts'
import type { Encode } from '../encode/index.ts'
import { BinaryShapePlan } from '../plan/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { Size } from '../size/index.ts'
import { BinaryFieldSizers } from '../sizers/index.ts'
import type { SizedUnit } from '../unit/index.ts'

/**
 * A packet's schema turned into binary read and write steps
 * @class
 */
export class BinaryShape<P> implements SizedUnit<P> {
  /**
   * Handed to packets with nothing to carry
   */
  private static readonly unused: unknown[] = []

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
   * Bytes the fields of a fixed width take together
   */
  private fixed: number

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
   * Whether sizing works anything out for the writer
   */
  private readonly carries: boolean

  /**
   * Carries values from sizing to writing
   */
  private readonly stash: Stash

  /**
   * Byte order of every number
   */
  private readonly endian: Endian

  /**
   * @param type packet class it builds
   * @param endian byte order of every number
   */
  private constructor(type: SchemaType<P>, endian: Endian) {
    this.type = type
    this.names = []
    this.reads = []
    this.writes = []
    this.fixed = 0
    this.varied = []
    this.variedFields = []
    this.sizes = []
    this.decoder = BinaryShape.unready
    this.encoder = BinaryShape.unready
    this.measurer = BinaryShape.unready
    this.exact = true
    this.carries = BinaryCarry.packet(type)
    this.stash = new Stash()
    this.endian = endian
  }

  /**
   * Lets go of anything kept for the writer
   */
  public forget(): void {
    if (this.carries) this.stash.forget()
  }

  /**
   * Compiles a packet class and every packet nested in it
   * @param type packet class
   * @param known shapes compiled so far
   * @param endian byte order of every number
   */
  public static of<P>(
    type: SchemaType<P>,
    known: Map<unknown, BinaryShape<unknown>> = new Map<
      unknown,
      BinaryShape<unknown>
    >(),
    endian: Endian = 'big',
  ): BinaryShape<P> {
    const found = known.get(type)
    if (found !== undefined) return found as BinaryShape<P>

    const shape = new BinaryShape<P>(type, endian)
    known.set(type, shape)

    const resolve: ShapeResolver = (
      nested: SchemaType<unknown>,
    ): SizedUnit<unknown> => BinaryShape.of<unknown>(nested, known, endian)

    for (const entry of type.schema.entries) shape.compile(entry, resolve)

    shape.seal()
    return shape
  }

  /**
   * Most bytes a packet's fields can take, or Infinity
   * @param packet instance being sent
   */
  public bound(packet: object): number {
    if (!this.carries) return this.measurer(packet, BinaryShape.unused)

    const stash: unknown[] = []
    const size = this.measurer(packet, stash)
    if (Number.isFinite(size)) this.stash.keep(packet, stash)

    return size
  }

  /**
   * Most bytes a nested packet's fields can take
   * @param packet instance being sent
   * @param stash collects what sizing works out
   */
  public size(packet: object, stash: unknown[]): number {
    return this.measurer(packet, stash)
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
   * Compiles a direct byte reader
   */
  public compileFastRead(): DirectRead<P> {
    return DirectReadCompiler.compile<P>(this.type, this.endian)
  }

  /**
   * Compiles a direct framed byte writer
   * @param lengthSize bytes in the frame length prefix
   * @param opcodeSize bytes in the opcode
   * @param opcode packet opcode on the wire
   * @param maxFrameLength largest frame body allowed
   * @param maxDecompressedBytes largest uncompressed payload allowed for compressed framing, or null
   */
  public compileFastWrite(
    lengthSize: 1 | 2 | 4,
    opcodeSize: 1 | 2,
    opcode: number,
    maxFrameLength: number,
    maxDecompressedBytes: number | null = null,
  ): DirectWrite {
    return DirectWriteCompiler.compile(
      this.type,
      this.endian,
      lengthSize,
      opcodeSize,
      opcode,
      maxFrameLength,
      maxDecompressedBytes,
      this.carries ? this.stash : null,
    )
  }

  /**
   * Compiles a direct byte writer prefixed by one header byte, or null
   * @param prefix leading header byte
   * @param maxLength largest encoded byte size allowed
   */
  public compileFastPrefixedWrite(
    prefix: number,
    maxLength: number,
  ): DirectWrite | null {
    return DirectWriteCompiler.compilePrefixed(
      this.type,
      this.endian,
      prefix,
      maxLength,
      this.carries ? this.stash : null,
    )
  }

  /**
   * Compiles one field
   * @param entry the field and its name
   * @param resolve nested shape compiler
   */
  private compile(entry: SchemaEntry, resolve: ShapeResolver): void {
    const size = BinaryFieldSizers.compile(entry.field, resolve, this.endian)
    this.names.push(entry.name)
    this.reads.push(BinaryFieldReaders.compile(entry.field, resolve))
    this.writes.push(BinaryFieldWriters.compile(entry.field, resolve))
    this.exact &&= BinaryTraits.of(
      entry.field,
      new Set<unknown>([this.type]),
    ).exact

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
   */
  private seal(): void {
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
      this.carries,
    )
  }
}
