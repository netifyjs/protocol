import {
  ByteBuf,
  DecoderError,
  EncoderError,
  type Endian,
} from '@netifyjs/netify'

import { Compiled } from '../../compiled/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { CustomField } from '../../field/custom/index.ts'
import { DateField } from '../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
  type DiscriminatedVariants,
} from '../../field/discriminated/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { JsonField } from '../../field/json/index.ts'
import { ListField } from '../../field/list/index.ts'
import { LiteralField } from '../../field/literal/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { NumberField, type NumberKind } from '../../field/number/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { SetField } from '../../field/set/index.ts'
import { TextField } from '../../field/text/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UnionField } from '../../field/union/index.ts'
import { UuidField } from '../../field/uuid/index.ts'
import { Packet } from '../../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { PacketReader } from '../reader/index.ts'
import type { PacketWriter } from '../writer/index.ts'

/**
 * Reads one field's value
 */
type Read = (reader: PacketReader) => unknown

/**
 * Writes one field's value
 */
type Write = (value: unknown, writer: PacketWriter) => void

/**
 * Most bytes one field's value takes
 */
type Size = (value: unknown) => number

/**
 * Most bytes a whole packet's fields take
 */
type Bound = (packet: object) => number

/**
 * Reads a whole packet
 */
type Decode<P> = (reader: PacketReader) => P

/**
 * Writes a whole packet
 */
type Encode = (packet: object, writer: PacketWriter) => void

/**
 * Reads a packet straight off raw bytes
 */
export type DirectRead<P = object> = (
  bytes: Uint8Array,
  start: number,
  end: number,
) => P

/**
 * Writes a framed packet straight into a byte array
 */
export type DirectWrite = (
  packet: object,
  target: Uint8Array,
  offset: number,
) => number

/**
 * Decodes UTF-8 straight out of a byte array
 */
type Utf8Slice = (this: Uint8Array, start: number, end: number) => string

/**
 * Writes UTF-8 straight into a byte array
 */
type Utf8Write = (
  this: Uint8Array,
  text: string,
  offset: number,
  length: number,
) => number

/**
 * Where Bun keeps its native UTF-8 helpers
 */
type Utf8Source = {
  /**
   * Decodes a byte range
   */
  readonly utf8Slice: Utf8Slice

  /**
   * Writes text at an offset
   */
  readonly utf8Write: Utf8Write
}

/**
 * Shared state while compiling a direct byte reader
 */
type DirectReadContext = {
  /**
   * Whether multi-byte numbers are little endian
   */
  readonly little: boolean

  /**
   * Compiled function parameter names
   */
  readonly parameters: string[]

  /**
   * Compiled function parameter values
   */
  readonly values: unknown[]

  /**
   * Inner helper declarations for nested schemas
   */
  readonly helpers: string[]

  /**
   * Helper function name by nested schema class
   */
  readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  nextHelper: number
}

/**
 * Single-slot wire value cached between sizing and writing a transformed field
 */
type WireCache = {
  /**
   * Whether a validated wire value is waiting
   */
  has: boolean

  /**
   * Input value the cached wire form belongs to
   */
  input: unknown

  /**
   * Validated wire value for the input
   */
  wire: unknown
}

/**
 * Shared state while compiling a direct byte writer
 */
type DirectWriteContext = {
  /**
   * Whether multi-byte numbers are little endian
   */
  readonly little: boolean

  /**
   * Compiled function parameter names
   */
  readonly parameters: string[]

  /**
   * Compiled function parameter values
   */
  readonly values: unknown[]

  /**
   * Inner helper declarations for nested schemas
   */
  readonly helpers: string[]

  /**
   * Write helper name by nested schema class
   */
  readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  nextHelper: number
}

/**
 * A packet's schema turned into binary read and write steps
 * @class
 */
export class BinaryShape<P> {
  /**
   * Shared 8-byte scratch array for float and 64-bit conversions
   */
  private static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * Shared 16-byte scratch array for UUID writes
   */
  private static readonly uuidBytes: Uint8Array = new Uint8Array(
    UuidField.byteLength,
  )

  /**
   * DataView over the shared 8-byte scratch array
   */
  private static readonly scratchView: DataView = new DataView(
    BinaryShape.scratchBytes.buffer,
  )

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nested depth during bound computation
   */
  private static boundDepth = 0

  /**
   * Active nested depth during packet encoding
   */
  private static encodeDepth = 0

  /**
   * Bun's native UTF-8 decoder on plain byte arrays
   */
  private static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Slice

  /**
   * Bun's native UTF-8 writer on plain byte arrays
   */
  private static readonly utf8Write: Utf8Write = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Write

  /**
   * Most bytes each kind of number takes
   */
  private static readonly widths: Readonly<Record<NumberKind, number>> = {
    int8: 1,
    uint8: 1,
    int16: 2,
    uint16: 2,
    int32: 4,
    uint32: 4,
    float32: 4,
    float64: 8,
    varint: 8,
    varuint: 8,
  }

  /**
   * Stands in for the compiled steps while a packet that holds itself is built
   */
  private static readonly unready = (): never => {
    throw new Error('Shape is still being built')
  }

  /**
   * Reads a flag byte, refusing anything but 0 and 1
   * @param reader positioned at the flag
   */
  private static readonly flag = (reader: PacketReader): boolean => {
    const byte = reader.uint8()
    if (byte > 1) throw new DecoderError('Flag is invalid')

    return byte === 1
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
   * Per-transform caches populated during bound and cleared after writing
   */
  private readonly caches: WireCache[]

  /**
   * @param type the packet class it builds
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.names = []
    this.reads = []
    this.writes = []
    this.trustedWrites = []
    this.fixed = 0
    this.varied = []
    this.variedFields = []
    this.sizes = []
    this.decoder = BinaryShape.unready
    this.encoder = BinaryShape.unready
    this.measurer = BinaryShape.unready
    this.exact = true
    this.caches = []
  }

  /**
   * Clears cached transform wire values so stale entries never survive skipped or failed writes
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
   * @param type the packet class
   * @param known shapes compiled so far, for packets that hold themselves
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

    for (const entry of type.schema.entries) shape.compile(entry, known)
    shape.seal()
    return shape
  }

  /**
   * Most bytes a packet's fields can take, Infinity if a custom field can't say
   * @param packet what's being sent
   */
  public bound(packet: object): number {
    return this.measurer(packet)
  }

  /**
   * Why a packet can't go on a binary wire, or null
   * @param type the packet class
   */
  public static refusal(type: SchemaType<unknown>): string | null {
    const entries = type.schema.entries
    const seen = new Set<unknown>()

    for (let index = 0; index < entries.length; index++) {
      const field = entries[index]?.field
      if (field === undefined) continue

      const last = index === entries.length - 1
      if (BinaryShape.rest(field) && last) continue
      if (BinaryShape.holdsRest(field, seen)) {
        return 'Rest of the packet must come last'
      }
    }

    return null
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
   * @param packet what's being sent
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
    if (size > BinaryShape.smallCopy) return bytes.slice(start, start + size)

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(bytes, start, copy, 0, size)
    return copy
  }

  /**
   * Compiles a direct byte reader for supported schemas, or null
   * @param endian byte order of every number
   */
  public compileFastRead(endian: Endian): DirectRead<P> | null {
    const schema = this.type.schema
    const entries = schema.entries
    const maker = Packet.maker<P>(this.type)
    const parameters: string[] = [
      'type',
      'schema',
      'Failure',
      'Shape',
      'Uuid',
      'utf8Slice',
      'sb',
      'sv',
    ]
    const values: unknown[] = [
      this.type,
      schema,
      DecoderError,
      BinaryShape,
      UuidField,
      BinaryShape.utf8Slice,
      BinaryShape.scratchBytes,
      BinaryShape.scratchView,
    ]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const context: DirectReadContext = {
      little: endian === 'little',
      parameters,
      values,
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
    }
    const sequence: {
      readonly field: FieldType<unknown>
      readonly valueName: string
      readonly tag: string
    }[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      sequence.push({ field: entry.field, valueName, tag: String(index) })
      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    const steps = BinaryShape.emitDirectReadSequence(sequence, context)
    if (steps === null) return null

    steps.push(
      "if (at !== end) throw new Failure('Packet has bytes left over')",
    )
    const build =
      maker === null
        ? `type.from({ ${fields.join(', ')} })`
        : `new make(${args.join(', ')})`
    if (schema.rules.length > 0) {
      steps.push(
        `const packet = ${build}`,
        'const reason = schema.breach(packet)',
        'if (reason !== null) throw new Failure(reason)',
        'return packet',
      )
    } else {
      steps.push(`return ${build}`)
    }

    const preamble =
      context.helpers.length > 0
        ? ['let at = start', 'let depth = 0', ...context.helpers]
        : ['let at = start']
    return Compiled.build<DirectRead<P>>(
      parameters,
      values,
      [
        'return function fastRead(bytes, start, end) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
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
    const schema = this.type.schema
    const little = endian === 'little'
    const compressed = maxDecompressedBytes !== null
    const header = lengthSize + (compressed ? 1 : 0) + opcodeSize
    const entries = schema.entries
    const parameters: string[] = [
      'schema',
      'Failure',
      'Buf',
      'Uuid',
      'utf8Write',
      'sb',
      'sv',
    ]
    const values: unknown[] = [
      schema,
      EncoderError,
      ByteBuf,
      UuidField,
      BinaryShape.utf8Write,
      BinaryShape.scratchBytes,
      BinaryShape.scratchView,
    ]
    const context: DirectWriteContext = {
      little,
      parameters,
      values,
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
    }
    const steps: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const key = Compiled.key(entry.name)
      const valueName = `v${String(index)}`
      const tag = String(index)
      const step = BinaryShape.emitDirectWrite(
        entry.field,
        valueName,
        tag,
        context,
      )
      if (step === null) return null

      steps.push(`const ${valueName} = packet[${key}]`)
      if (step.length > 0) steps.push(step)
    }

    if (compressed) {
      steps.push(
        'const total = at - offset',
        `const body = total - ${String(lengthSize)}`,
        `if (body - 1 > ${String(maxDecompressedBytes)} || body > ${String(maxFrameLength)}) throw new Failure('Packet is too large')`,
        BinaryShape.emitPutInteger('offset', lengthSize, 'body', little),
        `target[offset + ${String(lengthSize)}] = 0`,
        BinaryShape.emitPutInteger(
          `offset + ${String(lengthSize + 1)}`,
          opcodeSize,
          String(opcode),
          little,
        ),
        'return total',
      )
    } else {
      steps.push(
        'const total = at - offset',
        `const body = total - ${String(lengthSize)}`,
        `if (body > ${String(maxFrameLength)}) throw new Failure('Packet is too large')`,
        BinaryShape.emitPutInteger('offset', lengthSize, 'body', little),
        BinaryShape.emitPutInteger(
          `offset + ${String(lengthSize)}`,
          opcodeSize,
          String(opcode),
          little,
        ),
        'return total',
      )
    }

    const preamble =
      context.helpers.length > 0
        ? [
            `let at = offset + ${String(header)}`,
            'let depth = 0',
            ...context.helpers,
          ]
        : [`let at = offset + ${String(header)}`]
    return Compiled.build<DirectWrite>(
      parameters,
      values,
      [
        'return function fastWrite(packet, target, offset) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Compiles the read, write and size steps into one function each
   */
  private seal(): void {
    const entries = this.type.schema.entries
    const keys = this.names.map((name: string): string => Compiled.key(name))
    const ruled = this.type.schema.rules.length > 0
    const check = ruled
      ? 'const reason = schema.breach(packet)\nif (reason !== null) throw new Failure(reason)\n'
      : ''

    const maker = Packet.maker<P>(this.type)
    const readParameters: string[] = ['type', 'schema', 'Failure']
    const readValues: unknown[] = [this.type, this.type.schema, DecoderError]
    if (maker !== null) {
      readParameters.push('make')
      readValues.push(maker)
    }

    const readSteps: string[] = []

    for (let index = 0; index < keys.length; index++) {
      const field = entries[index]?.field
      const inline = field === undefined ? null : BinaryShape.inlineRead(field)
      if (inline !== null) {
        readSteps.push(`const v${String(index)} = ${inline}`)
        continue
      }

      const label = `r${String(index)}`
      readParameters.push(label)
      readValues.push(this.reads[index])
      readSteps.push(`const v${String(index)} = ${label}(reader)`)
    }

    const buildPacket =
      maker === null
        ? `type.from({ ${keys.map((key: string, index: number): string => `${key}: v${String(index)}`).join(', ')} })`
        : `new make(${keys.map((_: string, index: number): string => `v${String(index)}`).join(', ')})`
    this.decoder = Compiled.build<Decode<P>>(
      readParameters,
      readValues,
      [
        'return function read(reader) {',
        ...readSteps,
        `const packet = ${buildPacket}`,
        check,
        'return packet',
        '}',
      ].join('\n'),
    )

    const writeParameters: string[] = ['schema', 'Failure']
    const writeValues: unknown[] = [this.type.schema, EncoderError]
    const writeSteps: string[] = []

    for (let index = 0; index < keys.length; index++) {
      const key = keys[index] ?? '""'
      const field = entries[index]?.field
      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const inline =
        field === undefined
          ? null
          : BinaryShape.inlineWrite(field, valueName, fieldName)
      if (inline !== null) {
        writeParameters.push(fieldName)
        writeValues.push(field)
        writeSteps.push(`const ${valueName} = packet[${key}]`)
        writeSteps.push(inline)
        continue
      }

      const label = `w${String(index)}`
      writeParameters.push(label)
      writeValues.push(this.writes[index])
      writeSteps.push(`${label}(packet[${key}], writer)`)
    }

    this.encoder = Compiled.build<Encode>(
      writeParameters,
      writeValues,
      [
        'return function write(packet, writer) {',
        check,
        ...writeSteps,
        '}',
      ].join('\n'),
    )

    const sizeParameters: string[] = ['fixed']
    const sizeValues: unknown[] = [this.fixed]
    const sized: string[] = ['fixed']

    for (let index = 0; index < this.varied.length; index++) {
      const name = this.varied[index] ?? ''
      const field = this.variedFields[index]
      const expression = `packet[${Compiled.key(name)}]`
      const inline =
        field === undefined ? null : BinaryShape.inlineSize(field, expression)
      if (inline !== null) {
        sized.push(inline)
        continue
      }

      const label = `s${String(index)}`
      sizeParameters.push(label)
      sizeValues.push(this.sizes[index])
      sized.push(`${label}(${expression})`)
    }

    this.measurer = Compiled.build<Bound>(
      sizeParameters,
      sizeValues,
      `return function bound(packet) {\nreturn ${sized.join(' + ')}\n}`,
    )
  }

  /**
   * Inline read expression for an unruled primitive field, or null
   * @param field what it holds
   */
  private static inlineRead(field: FieldType<unknown>): string | null {
    if (field.ruled) return null
    if (field instanceof NumberField) {
      return `reader.${BinaryShape.numberMethod(field.kind)}()`
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64' ? 'reader.int64()' : 'reader.uint64()'
    }

    if (field instanceof TextField) {
      return `reader.string(${String(field.prefix)})`
    }

    if (field instanceof BytesField) {
      return field.prefix === 0
        ? 'reader.rest()'
        : `reader.blob(${String(field.prefix)})`
    }

    return null
  }

  /**
   * Inline check and write statements for a simple field, or null
   * @param field what it holds
   * @param value local variable holding the field value
   * @param owner bound variable holding the field
   */
  private static inlineWrite(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): string | null {
    if (field.rules.length > 0) return null
    if (field instanceof NumberField) {
      const method = BinaryShape.numberMethod(field.kind)
      const check = BinaryShape.numberCheck(field, value)
      return `if (${check}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')\nwriter.${method}(${value})`
    }

    if (field instanceof BooleanField) {
      return `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')\nwriter.boolean(${value})`
    }

    if (field instanceof TextField && !field.hasContentCheck) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')\nwriter.string(${value}, ${String(field.prefix)})`
    }

    if (field instanceof BytesField) {
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.fixed !== null) {
        checks.push(`${value}.length !== ${String(field.fixed)}`)
      } else {
        if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
        if (field.max !== null) {
          checks.push(`${value}.length > ${String(field.max)}`)
        }
      }

      const call =
        field.fixed !== null || field.prefix === 0
          ? `writer.bytes(${value})`
          : `writer.blob(${value}, ${String(field.prefix)})`
      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')\n${call}`
    }

    return null
  }

  /**
   * Inline bound expression for a variable primitive field, or null
   * @param field what it holds
   * @param value expression reading the field from the packet
   */
  private static inlineSize(
    field: FieldType<unknown>,
    value: string,
  ): string | null {
    if (field instanceof TextField) {
      return `(${String(field.prefix)} + (typeof ${value} === 'string' ? 3 * ${value}.length : 0))`
    }

    if (field instanceof BytesField) {
      return `(${String(field.prefix)} + (${value} instanceof Uint8Array ? ${value}.length : 0))`
    }

    return null
  }

  /**
   * Fixed wire byte width of a field supported by direct reads, or null
   * @param field field to inspect
   */
  private static directFixedWidth(field: FieldType<unknown>): number | null {
    if (field instanceof NumberField) {
      if (field.kind === 'varint' || field.kind === 'varuint') return null

      return BinaryShape.widths[field.kind]
    }

    if (field instanceof BigIntField) return 8
    if (field instanceof QuantizedField) return field.width
    if (field instanceof BooleanField) return 1
    if (ChoiceField.is(field)) return field.width
    if (field instanceof LiteralField) return 0
    if (FallbackField.is(field))
      return BinaryShape.directFixedWidth(field.inner)
    if (field instanceof BytesField) return field.fixed
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    return null
  }

  /**
   * Emits direct byte read statements for a field sequence, coalescing fixed-width bounds checks
   * @param items ordered fields and variable bindings
   * @param context compilation state
   */
  private static emitDirectReadSequence(
    items: readonly {
      readonly field: FieldType<unknown>
      readonly valueName: string
      readonly tag: string
    }[],
    context: DirectReadContext,
  ): string[] | null {
    const steps: string[] = []
    let index = 0

    while (index < items.length) {
      const item = items[index]
      if (item === undefined) {
        index += 1
        continue
      }

      const firstWidth = BinaryShape.directFixedWidth(item.field)
      if (firstWidth === null) {
        const step = BinaryShape.emitDirectRead(
          item.field,
          item.valueName,
          item.tag,
          context,
          false,
        )
        if (step === null) return null

        steps.push(step)
        index += 1
        continue
      }

      let total = firstWidth
      let runEnd = index + 1
      while (runEnd < items.length) {
        const next = items[runEnd]
        if (next === undefined) break

        const nextWidth = BinaryShape.directFixedWidth(next.field)
        if (nextWidth === null) break

        total += nextWidth
        runEnd += 1
      }

      if (total === 1) {
        steps.push("if (at >= end) throw new Failure('Packet is too short')")
      } else if (total > 1) {
        steps.push(
          `if (at + ${String(total)} > end) throw new Failure('Packet is too short')`,
        )
      }

      for (let cursor = index; cursor < runEnd; cursor++) {
        const current = items[cursor]
        if (current === undefined) continue

        const step = BinaryShape.emitDirectRead(
          current.field,
          current.valueName,
          current.tag,
          context,
          true,
        )
        if (step === null) return null

        steps.push(step)
      }

      index = runEnd
    }

    return steps
  }

  /**
   * Direct byte read statements for one field, or null
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param checked whether a coalesced bounds check already covers this field
   */
  private static emitDirectRead(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectReadContext,
    checked = false,
  ): string | null {
    const little = context.little
    const parameters = context.parameters
    const values = context.values
    const owner = `f_${tag}`
    let bound = false
    const bindField = (): void => {
      if (bound) return

      bound = true
      parameters.push(owner)
      values.push(field)
    }
    const appendRule = (code: string): string => {
      if (field.rules.length === 0) return code

      bindField()
      return `${code}\nconst rr_${tag} = ${owner}.breach(${value})\nif (rr_${tag} !== null) throw new Failure(rr_${tag})`
    }

    if (field instanceof NumberField) {
      let read: string | null
      if (field.kind === 'float32') {
        const lines: string[] = []
        if (!checked) {
          lines.push(
            "if (at + 4 > end) throw new Failure('Packet is too short')",
          )
        }

        lines.push(
          'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]',
          `const ${value} = sv.getFloat32(0, ${String(little)})`,
          'at += 4',
        )
        read = lines.join('\n')
      } else if (field.kind === 'float64') {
        const lines: string[] = []
        if (!checked) {
          lines.push(
            "if (at + 8 > end) throw new Failure('Packet is too short')",
          )
        }

        lines.push(
          'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
          `const ${value} = sv.getFloat64(0, ${String(little)})`,
          'at += 8',
        )
        read = lines.join('\n')
      } else if (field.kind === 'varuint') {
        read = [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let ${value} = bytes[at++]`,
          `if (${value} >= 0x80) {`,
          `${value} &= 0x7f`,
          `let sc_${tag} = 0x80`,
          `for (let c_${tag} = 1; ; c_${tag}++) {`,
          `if (c_${tag} >= 8) throw new Failure('Varint is too long')`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `const b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (c_${tag} === 7 && b_${tag} > 0x0f && b_${tag} < 0x80) throw new Failure('Varint is too large')`,
          `${value} += (b_${tag} & 0x7f) * sc_${tag}`,
          `if (b_${tag} < 0x80) break`,
          `sc_${tag} *= 0x80`,
          '}',
          '}',
        ].join('\n')
      } else if (field.kind === 'varint') {
        read = [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let vr_${tag} = bytes[at++]`,
          `let ${value}`,
          `if (vr_${tag} < 0x80) {`,
          `${value} = (vr_${tag} & 1) === 0 ? vr_${tag} >>> 1 : -((vr_${tag} + 1) >>> 1)`,
          '} else {',
          `vr_${tag} &= 0x7f`,
          `let sc_${tag} = 0x80`,
          `let hi_${tag} = false`,
          `for (let c_${tag} = 1; ; c_${tag}++) {`,
          `if (c_${tag} >= 8) throw new Failure('Varint is too long')`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `const b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (c_${tag} === 7) {`,
          `if (b_${tag} >= 0x80) throw new Failure('Varint is too long')`,
          `if (b_${tag} > 0x1f) throw new Failure('Varint is too large')`,
          `if (b_${tag} > 0x0f) {`,
          `const zz_${tag} = BigInt(vr_${tag}) + (BigInt(b_${tag}) << 49n)`,
          `${value} = Number((zz_${tag} & 1n) === 0n ? zz_${tag} >> 1n : -((zz_${tag} + 1n) >> 1n))`,
          `if (${value} < Number.MIN_SAFE_INTEGER || ${value} > Number.MAX_SAFE_INTEGER) throw new Failure('Varint is too large')`,
          `hi_${tag} = true; break`,
          '}',
          '}',
          `vr_${tag} += (b_${tag} & 0x7f) * sc_${tag}`,
          `if (b_${tag} < 0x80) break`,
          `sc_${tag} *= 0x80`,
          '}',
          `if (!hi_${tag}) ${value} = vr_${tag} % 2 === 0 ? vr_${tag} / 2 : -(vr_${tag} + 1) / 2`,
          '}',
        ].join('\n')
      } else {
        read = BinaryShape.emitReadInteger(field.kind, value, little, checked)
      }

      if (read === null) return null
      if (!field.ruled) return read

      bindField()
      const guard = field.whole
        ? `${value} < ${String(field.min)} || ${value} > ${String(field.max)}`
        : `!Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}`
      return appendRule(
        `${read}\nif (${guard}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is out of range')`,
      )
    }

    if (field instanceof BigIntField) {
      const lines: string[] = []
      if (!checked) {
        lines.push("if (at + 8 > end) throw new Failure('Packet is too short')")
      }

      lines.push(
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
        `const ${value} = sv.${field.kind === 'int64' ? 'getBigInt64' : 'getBigUint64'}(0, ${String(little)})`,
        'at += 8',
      )
      const read = lines.join('\n')
      if (!field.ruled) return read

      bindField()
      return appendRule(
        `${read}\nif (${value} < ${String(field.min)}n || ${value} > ${String(field.max)}n) throw new Failure(${owner}.refusal(${value}) ?? 'Number is out of range')`,
      )
    }

    if (field instanceof QuantizedField) {
      bindField()
      const rawVar = `qr_${tag}`
      const lines = [
        BinaryShape.emitReadPrefix(field.width, rawVar, little, checked),
      ]
      const maxWire = 2 ** (8 * field.width) - 1
      if (field.steps < maxWire) {
        lines.push(
          `if (${rawVar} > ${String(field.steps)}) throw new Failure('Number is out of range')`,
        )
      }

      lines.push(`const ${value} = ${owner}.unpack(${rawVar})`)
      return appendRule(lines.join('\n'))
    }

    if (field instanceof BooleanField) {
      const lines: string[] = []
      if (!checked) {
        lines.push("if (at >= end) throw new Failure('Packet is too short')")
      }

      lines.push(
        `const bf_${tag} = bytes[at++]`,
        `if (bf_${tag} > 1) throw new Failure('Flag is invalid')`,
        `const ${value} = bf_${tag} === 1`,
      )
      return appendRule(lines.join('\n'))
    }

    if (ChoiceField.is(field)) {
      const namesVar = `cn_${tag}`
      parameters.push(namesVar)
      values.push(field.names)
      const idxVar = `ci_${tag}`
      const readIdx = BinaryShape.emitReadPrefix(
        field.width,
        idxVar,
        little,
        checked,
      )
      return appendRule(
        [
          readIdx,
          `const ${value} = ${namesVar}[${idxVar}]`,
          `if (${value} === undefined) throw new Failure('Choice is unknown')`,
        ].join('\n'),
      )
    }

    if (field instanceof LiteralField) {
      const literalVar = `lt_${tag}`
      parameters.push(literalVar)
      values.push(field.value)
      return appendRule(`const ${value} = ${literalVar}`)
    }

    if (FallbackField.is(field)) {
      const inner = BinaryShape.emitDirectRead(
        field.inner,
        value,
        `${tag}_d`,
        context,
        checked,
      )
      return inner === null ? null : appendRule(inner)
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null) {
        const size = String(field.fixed)
        const lines: string[] = []
        if (!checked) {
          lines.push(
            `if (at + ${size} > end) throw new Failure('Packet is too short')`,
          )
        }

        lines.push(
          `const ${value} = Shape.copySlice(bytes, at, ${size})`,
          `at += ${size}`,
        )
        return appendRule(lines.join('\n'))
      }

      const lengthVar = `bl_${tag}`
      const readLength =
        field.prefix === 0
          ? `const ${lengthVar} = end - at`
          : `${BinaryShape.emitReadPrefix(field.prefix, lengthVar, little)}\nif (at + ${lengthVar} > end) throw new Failure('Packet is too short')`
      const lines = [readLength]
      if (field.min > 0) {
        lines.push(
          `if (${lengthVar} < ${String(field.min)}) throw new Failure('Bytes are too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${lengthVar} > ${String(field.max)}) throw new Failure('Bytes are too long')`,
        )
      }

      lines.push(
        `const ${value} = Shape.copySlice(bytes, at, ${lengthVar})`,
        `at += ${lengthVar}`,
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof UuidField) {
      const lines: string[] = []
      if (!checked) {
        lines.push(
          "if (at + 16 > end) throw new Failure('Packet is too short')",
        )
      }

      lines.push(`const ${value} = Uuid.readBytes(bytes, at)`, 'at += 16')
      return appendRule(lines.join('\n'))
    }

    if (FlagsField.is(field)) {
      bindField()
      const maskVar = `fm_${tag}`
      const lines = [
        BinaryShape.emitReadPrefix(field.width, maskVar, little, checked),
      ]
      if (field.names.length < field.width * 8) {
        lines.push(
          `if (((${maskVar} >>> 0) & ~${String(field.validMask)}) !== 0) throw new Failure('Flags are invalid')`,
        )
      }

      lines.push(`const ${value} = ${owner}.unpack(${maskVar})`)
      return appendRule(lines.join('\n'))
    }

    if (field instanceof DateField) {
      const hiExpr = little
        ? '(bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)) | 0'
        : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) | 0'
      const loExpr = little
        ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0'
        : '((bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7]) >>> 0'
      const msVar = `dm_${tag}`
      const lines: string[] = []
      if (!checked) {
        lines.push("if (at + 8 > end) throw new Failure('Packet is too short')")
      }

      lines.push(
        `const ${msVar} = (${hiExpr}) * 4294967296 + (${loExpr})`,
        'at += 8',
        `if (${msVar} < ${String(field.minMs)} || ${msVar} > ${String(field.maxMs)}) throw new Failure('Date is out of range')`,
        `const ${value} = new Date(${msVar})`,
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof TextField) {
      const lengthVar = `sl_${tag}`
      const lines = [
        BinaryShape.emitReadPrefix(field.prefix, lengthVar, little),
        `if (at + ${lengthVar} > end) throw new Failure('Packet is too short')`,
      ]
      if (field.min > 0) {
        lines.push(
          `if (${lengthVar} < ${String(field.min)}) throw new Failure('Text is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${lengthVar} > ${String(3 * field.max)}) throw new Failure('Text is too long')`,
        )
      }

      lines.push(
        `const ${value} = utf8Slice.call(bytes, at, at + ${lengthVar})`,
        `at += ${lengthVar}`,
      )
      const checks: string[] = []
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      if (checks.length > 0) {
        bindField()
        lines.push(
          `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`,
        )
      }

      if (field.hasContentCheck) {
        bindField()
        lines.push(
          `const tc_${tag} = ${owner}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      return appendRule(lines.join('\n'))
    }

    if (field instanceof OptionalField) {
      const innerVar = `oi_${tag}`
      const innerCode = BinaryShape.emitDirectRead(
        field.inner,
        innerVar,
        `${tag}_o`,
        context,
      )
      if (innerCode === null) return null

      return appendRule(
        [
          "if (at >= end) throw new Failure('Packet is too short')",
          `const of_${tag} = bytes[at++]`,
          `if (of_${tag} > 1) throw new Failure('Flag is invalid')`,
          `let ${value}`,
          `if (of_${tag} === 0) {`,
          `${value} = null`,
          '} else {',
          innerCode,
          `${value} = ${innerVar}`,
          '}',
        ].join('\n'),
      )
    }

    if (field instanceof ListField) {
      const minItem = BinaryShape.least(field.item, new Set<unknown>(), 0)
      if (minItem === 0) return null

      const itemVar = `li_${tag}`
      const itemCode = BinaryShape.emitDirectRead(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      if (itemCode === null) return null

      const countVar = `lc_${tag}`
      const lines = [BinaryShape.emitReadPrefix(field.prefix, countVar, little)]
      if (field.min > 0) {
        lines.push(
          `if (${countVar} < ${String(field.min)}) throw new Failure('List is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${countVar} > ${String(field.max)}) throw new Failure('List is too long')`,
        )
      }

      lines.push(
        `if (${countVar} * ${String(minItem)} > end - at) throw new Failure('Packet is too short')`,
        `const ${value} = new Array(${countVar})`,
        `for (let idx_${tag} = 0; idx_${tag} < ${countVar}; idx_${tag}++) {`,
        itemCode,
        `${value}[idx_${tag}] = ${itemVar}`,
        '}',
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof SetField) {
      const minItem = BinaryShape.least(field.item, new Set<unknown>(), 0)
      if (minItem === 0) return null

      const itemVar = `si_${tag}`
      const itemCode = BinaryShape.emitDirectRead(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      if (itemCode === null) return null

      const countVar = `ec_${tag}`
      const lines = [BinaryShape.emitReadPrefix(field.prefix, countVar, little)]
      if (field.min > 0) {
        lines.push(
          `if (${countVar} < ${String(field.min)}) throw new Failure('Set is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${countVar} > ${String(field.max)}) throw new Failure('Set is too long')`,
        )
      }

      lines.push(
        `if (${countVar} * ${String(minItem)} > end - at) throw new Failure('Packet is too short')`,
        `const ${value} = new Set()`,
        `for (let idx_${tag} = 0; idx_${tag} < ${countVar}; idx_${tag}++) {`,
        itemCode,
        `if (${value}.has(${itemVar})) throw new Failure('Item is repeated')`,
        `${value}.add(${itemVar})`,
        '}',
      )
      return appendRule(lines.join('\n'))
    }

    if (TupleField.is(field)) {
      const itemVars: string[] = []
      const tupleItems: {
        readonly field: FieldType<unknown>
        readonly valueName: string
        readonly tag: string
      }[] = []
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        tupleItems.push({
          field: item,
          valueName: itemVar,
          tag: `${tag}_t${String(index)}`,
        })
        itemVars.push(itemVar)
      }

      const lines = BinaryShape.emitDirectReadSequence(tupleItems, context)
      if (lines === null) return null

      lines.push(`const ${value} = [${itemVars.join(', ')}]`)
      return appendRule(lines.join('\n'))
    }

    if (field instanceof MapField) {
      const minPair = BinaryShape.pair(field, 0)
      if (minPair === 0) return null

      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyCode = BinaryShape.emitDirectRead(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
      )
      if (keyCode === null) return null

      const itemCode = BinaryShape.emitDirectRead(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
      )
      if (itemCode === null) return null

      const countVar = `mc_${tag}`
      const lines = [BinaryShape.emitReadPrefix(field.prefix, countVar, little)]
      if (field.min > 0) {
        lines.push(
          `if (${countVar} < ${String(field.min)}) throw new Failure('Map is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${countVar} > ${String(field.max)}) throw new Failure('Map is too long')`,
        )
      }

      lines.push(
        `if (${countVar} * ${String(minPair)} > end - at) throw new Failure('Map is too long')`,
        `const ${value} = new Map()`,
        `for (let idx_${tag} = 0; idx_${tag} < ${countVar}; idx_${tag}++) {`,
        keyCode,
        `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
        `if (${value}.has(${keyVar})) throw new Failure('Key is repeated')`,
        itemCode,
        `${value}.set(${keyVar}, ${itemVar})`,
        '}',
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof NestedField) {
      const helper = BinaryShape.emitNestedReadHelper(field.type, context)
      if (helper === null) return null

      return appendRule(`const ${value} = ${helper}()`)
    }

    if (DiscriminatedField.is(field)) {
      const cases: string[] = []
      for (const entry of field.entries) {
        const helper = BinaryShape.emitNestedReadHelper(entry.type, context)
        if (helper === null) return null

        cases.push(`case ${String(entry.index)}: ${value} = ${helper}(); break`)
      }

      return appendRule(
        [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let ${value}`,
          'switch (bytes[at++]) {',
          ...cases,
          "default: throw new Failure('Variant is unknown')",
          '}',
        ].join('\n'),
      )
    }

    return null
  }

  /**
   * Emits or reuses a direct byte reader helper for a nested packet class
   * @param type nested packet class
   * @param context compilation state
   */
  private static emitNestedReadHelper(
    type: SchemaType<unknown>,
    context: DirectReadContext,
  ): string | null {
    const existing = context.helperNames.get(type)
    if (existing !== undefined) return existing

    const helperId = context.nextHelper++
    const helper = `rn_${String(helperId)}`
    context.helperNames.set(type, helper)

    const nestedSchema = type.schema
    const nestedMaker = Packet.maker<unknown>(type)
    const typeParam = `nt_${String(helperId)}`
    const schemaParam = `ns_${String(helperId)}`
    const makerParam = `nm_${String(helperId)}`
    context.parameters.push(typeParam, schemaParam)
    context.values.push(type, nestedSchema)
    if (nestedMaker !== null) {
      context.parameters.push(makerParam)
      context.values.push(nestedMaker)
    }

    const nestedSteps: string[] = [
      `if (depth >= ${String(BinaryShape.deepest)}) throw new Failure('Packet is too deep')`,
      'depth += 1',
    ]
    const nestedSequence: {
      readonly field: FieldType<unknown>
      readonly valueName: string
      readonly tag: string
    }[] = []
    const nestedFields: string[] = []
    const nestedArgs: string[] = []
    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const fieldVar = `nv_${String(helperId)}_${String(index)}`
      nestedSequence.push({
        field: entry.field,
        valueName: fieldVar,
        tag: `n${String(helperId)}_${String(index)}`,
      })
      nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
      nestedArgs.push(fieldVar)
    }

    const nestedBody = BinaryShape.emitDirectReadSequence(
      nestedSequence,
      context,
    )
    if (nestedBody === null) return null

    nestedSteps.push(...nestedBody)

    const build =
      nestedMaker === null
        ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
        : `new ${makerParam}(${nestedArgs.join(', ')})`
    nestedSteps.push(`const nested = ${build}`)
    if (nestedSchema.rules.length > 0) {
      nestedSteps.push(
        `const nr = ${schemaParam}.breach(nested)`,
        'if (nr !== null) throw new Failure(nr)',
      )
    }

    nestedSteps.push('depth -= 1', 'return nested')
    context.helpers.push(
      [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
    )
    return helper
  }

  /**
   * Direct byte check and write statements for one field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitDirectWrite(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectWriteContext,
  ): string | null {
    const little = context.little
    const parameters = context.parameters
    const values = context.values
    const owner = `f_${tag}`
    let bound = false
    const bindField = (): void => {
      if (bound) return

      bound = true
      parameters.push(owner)
      values.push(field)
    }
    const ruleLines = (): string[] => {
      if (field.rules.length === 0) return []

      bindField()
      return [
        `const rr_${tag} = ${owner}.breach(${value})`,
        `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
      ]
    }
    const fuse = (check: string, write: string): string => {
      const lines: string[] = []
      if (check.length > 0) lines.push(check)

      lines.push(...ruleLines())
      if (write.length > 0) lines.push(write)

      return lines.join('\n')
    }

    if (field instanceof NumberField) {
      bindField()
      const check = `if (${BinaryShape.numberCheck(field, value)}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`
      if (field.kind === 'float32') {
        return fuse(
          check,
          [
            `sv.setFloat32(0, ${value}, ${String(little)})`,
            'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]',
            'at += 4',
          ].join('\n'),
        )
      }

      if (field.kind === 'float64') {
        return fuse(
          check,
          [
            `sv.setFloat64(0, ${value}, ${String(little)})`,
            'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
            'at += 8',
          ].join('\n'),
        )
      }

      if (field.kind === 'varuint') {
        return fuse(
          check,
          [
            `if (${value} < 0x80) { target[at++] = ${value} } else {`,
            `let vr_${tag} = ${value}`,
            `while (vr_${tag} > 0x7f) { target[at++] = (vr_${tag} % 0x80) | 0x80; vr_${tag} = Math.floor(vr_${tag} / 0x80) }`,
            `target[at++] = vr_${tag}`,
            '}',
          ].join('\n'),
        )
      }

      if (field.kind === 'varint') {
        return fuse(
          check,
          [
            `if (${value} >= -64 && ${value} <= 63) { target[at++] = ${value} < 0 ? -${value} * 2 - 1 : ${value} * 2 }`,
            `else if (${value} >= -4503599627370496 && ${value} <= 4503599627370495) {`,
            `let vr_${tag} = ${value} < 0 ? -${value} * 2 - 1 : ${value} * 2`,
            `while (vr_${tag} > 0x7f) { target[at++] = (vr_${tag} % 0x80) | 0x80; vr_${tag} = Math.floor(vr_${tag} / 0x80) }`,
            `target[at++] = vr_${tag}`,
            '} else {',
            `let vb_${tag} = ${value} < 0 ? -BigInt(${value}) * 2n - 1n : BigInt(${value}) * 2n`,
            `while (vb_${tag} > 0x7fn) { target[at++] = Number(vb_${tag} & 0x7fn) | 0x80; vb_${tag} >>= 7n }`,
            `target[at++] = Number(vb_${tag})`,
            '}',
          ].join('\n'),
        )
      }

      const width = BinaryShape.integerWidth(field.kind)
      if (width === null) return null

      return fuse(
        check,
        `${BinaryShape.emitPutInteger('at', width, value, little)}\nat += ${String(width)}`,
      )
    }

    if (field instanceof BigIntField) {
      bindField()
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      return fuse(
        `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        [
          `sv.${field.kind === 'int64' ? 'setBigInt64' : 'setBigUint64'}(0, ${value}, ${String(little)})`,
          'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
          'at += 8',
        ].join('\n'),
      )
    }

    if (field instanceof QuantizedField) {
      bindField()
      const rawVar = `qw_${tag}`
      return fuse(
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        [
          `const ${rawVar} = ${owner}.pack(${value})`,
          BinaryShape.emitPutInteger('at', field.width, rawVar, little),
          `at += ${String(field.width)}`,
        ].join('\n'),
      )
    }

    if (field instanceof BooleanField) {
      bindField()
      return fuse(
        `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')`,
        `target[at++] = ${value} ? 1 : 0`,
      )
    }

    if (ChoiceField.is(field)) {
      bindField()
      const idxVar = `ci_${tag}`
      return fuse(
        `const ${idxVar} = typeof ${value} === 'string' ? ${owner}.indexOf(${value}) : -1\nif (${idxVar} < 0) throw new Failure('Choice is unknown')`,
        `${BinaryShape.emitPutInteger('at', field.width, idxVar, little)}\nat += ${String(field.width)}`,
      )
    }

    if (field instanceof LiteralField) {
      const literalVar = `lt_${tag}`
      parameters.push(literalVar)
      values.push(field.value)
      return fuse(
        `if (${value} !== ${literalVar}) throw new Failure('Value is unexpected')`,
        '',
      )
    }

    if (FallbackField.is(field)) {
      const inner = BinaryShape.emitDirectWrite(
        field.inner,
        value,
        `${tag}_d`,
        context,
      )
      if (inner === null) return null

      return fuse(inner, '')
    }

    if (field instanceof BytesField) {
      bindField()
      if (field.fixed !== null) {
        const size = String(field.fixed)
        return fuse(
          `if (!(${value} instanceof Uint8Array) || ${value}.length !== ${size}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')`,
          [
            field.fixed >= 24
              ? `target.set(${value}, at)`
              : `Buf.copyBytes(${value}, 0, target, at, ${size})`,
            `at += ${size}`,
          ].join('\n'),
        )
      }

      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const lenVar = `bl_${tag}`
      const lines = [`const ${lenVar} = ${value}.length`]
      if (field.prefix !== 0) {
        const largest = 2 ** (8 * field.prefix) - 1
        lines.push(
          `if (${lenVar} > ${String(largest)}) throw new Failure('Length is too large')`,
          BinaryShape.emitPutInteger('at', field.prefix, lenVar, little),
          `at += ${String(field.prefix)}`,
        )
      }

      lines.push(
        `if (${lenVar} >= 24) target.set(${value}, at)`,
        `else Buf.copyBytes(${value}, 0, target, at, ${lenVar})`,
        `at += ${lenVar}`,
      )
      return fuse(
        `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')`,
        lines.join('\n'),
      )
    }

    if (field instanceof UuidField) {
      return fuse(
        `if (typeof ${value} !== 'string' || !Uuid.writeBytes(${value}, target, at)) throw new Failure('UUID is invalid')`,
        'at += 16',
      )
    }

    if (FlagsField.is(field)) {
      bindField()
      const maskVar = `fm_${tag}`
      return fuse(
        `const ${maskVar} = ${owner}.pack(${value})\nif (${maskVar} < 0) throw new Failure('Flags are invalid')`,
        `${BinaryShape.emitPutInteger('at', field.width, maskVar, little)}\nat += ${String(field.width)}`,
      )
    }

    if (field instanceof DateField) {
      bindField()
      const msVar = `dm_${tag}`
      const hiVar = `dh_${tag}`
      const loVar = `dl_${tag}`
      const put = little
        ? `${BinaryShape.emitPutInteger('at', 4, loVar, true)}\n${BinaryShape.emitPutInteger('at + 4', 4, hiVar, true)}`
        : `${BinaryShape.emitPutInteger('at', 4, hiVar, false)}\n${BinaryShape.emitPutInteger('at + 4', 4, loVar, false)}`
      return fuse(
        [
          `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
          `const ${msVar} = ${value}.getTime()`,
          `if (!Number.isFinite(${msVar}) || ${msVar} < ${String(field.minMs)} || ${msVar} > ${String(field.maxMs)}) throw new Failure(${owner}.refusal(${value}) ?? 'Date is out of range')`,
        ].join('\n'),
        [
          `const ${hiVar} = Math.floor(${msVar} / 4294967296)`,
          `const ${loVar} = ${msVar} >>> 0`,
          put,
          'at += 8',
        ].join('\n'),
      )
    }

    if (field instanceof TextField) {
      bindField()
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const checkLines = [
        `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`,
      ]
      if (field.hasContentCheck) {
        checkLines.push(
          `const tc_${tag} = ${owner}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      const prefix = field.prefix
      const largest = 2 ** (8 * prefix) - 1
      const lenVar = `sl_${tag}`
      const lines = [
        `const st_${tag} = ${value}.length`,
        `let ${lenVar} = 0`,
        `if (st_${tag} > 0) {`,
        `if (st_${tag} <= 48) {`,
        `let ac_${tag} = true`,
        `const s0_${tag} = at + ${String(prefix)}`,
        `for (let i_${tag} = 0; i_${tag} < st_${tag}; i_${tag}++) {`,
        `const c_${tag} = ${value}.charCodeAt(i_${tag})`,
        `if (c_${tag} > 0x7f) { ac_${tag} = false; break }`,
        `target[s0_${tag} + i_${tag}] = c_${tag}`,
        '}',
        `${lenVar} = ac_${tag} ? st_${tag} : utf8Write.call(target, ${value}, s0_${tag}, 3 * st_${tag})`,
        '} else {',
        `${lenVar} = utf8Write.call(target, ${value}, at + ${String(prefix)}, 3 * st_${tag})`,
        '}',
        '}',
        `if (${lenVar} > ${String(largest)}) throw new Failure('Length is too large')`,
        BinaryShape.emitPutInteger('at', prefix, lenVar, little),
        `at += ${String(prefix)} + ${lenVar}`,
      ]
      return fuse(checkLines.join('\n'), lines.join('\n'))
    }

    if (field instanceof OptionalField) {
      const inner = BinaryShape.emitDirectWrite(
        field.inner,
        value,
        `${tag}_o`,
        context,
      )
      if (inner === null) return null

      return fuse(
        `if (${value} === null) { target[at++] = 0 } else {\ntarget[at++] = 1\n${inner}\n}`,
        '',
      )
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = BinaryShape.emitDirectWrite(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      if (inner === null) return null

      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      bindField()
      const largest = 2 ** (8 * field.prefix) - 1
      return fuse(
        [
          `if (${listChecks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'List is invalid')`,
          `if (${value}.length > ${String(largest)}) throw new Failure('Length is too large')`,
          BinaryShape.emitPutInteger(
            'at',
            field.prefix,
            `${value}.length`,
            little,
          ),
          `at += ${String(field.prefix)}`,
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          inner,
          '}',
        ].join('\n'),
        '',
      )
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const inner = BinaryShape.emitDirectWrite(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      if (inner === null) return null

      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) setChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      bindField()
      const largest = 2 ** (8 * field.prefix) - 1
      return fuse(
        `if (${setChecks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Set is invalid')`,
        [
          `if (${value}.size > ${String(largest)}) throw new Failure('Length is too large')`,
          BinaryShape.emitPutInteger(
            'at',
            field.prefix,
            `${value}.size`,
            little,
          ),
          `at += ${String(field.prefix)}`,
          `for (const ${itemVar} of ${value}) {`,
          inner,
          '}',
        ].join('\n'),
      )
    }

    if (TupleField.is(field)) {
      const lines: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) throw new Failure('Tuple is invalid')`,
      ]
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = BinaryShape.emitDirectWrite(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          context,
        )
        if (inner === null) return null

        lines.push(`const ${itemVar} = ${value}[${String(index)}]`)
        if (inner.length > 0) lines.push(inner)
      }

      return fuse(lines.join('\n'), '')
    }

    if (field instanceof MapField) {
      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyInner = BinaryShape.emitDirectWrite(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
      )
      if (keyInner === null) return null

      const valInner = BinaryShape.emitDirectWrite(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
      )
      if (valInner === null) return null

      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      bindField()
      const largest = 2 ** (8 * field.prefix) - 1
      return fuse(
        [
          `if (${mapChecks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Map is invalid')`,
          `if (${value}.size > ${String(largest)}) throw new Failure('Length is too large')`,
          BinaryShape.emitPutInteger(
            'at',
            field.prefix,
            `${value}.size`,
            little,
          ),
          `at += ${String(field.prefix)}`,
          `for (const [${keyVar}, ${itemVar}] of ${value}) {`,
          `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
          keyInner,
          valInner,
          '}',
        ].join('\n'),
        '',
      )
    }

    if (field instanceof NestedField) {
      const helper = BinaryShape.emitNestedWriteHelper(field.type, context)
      if (helper === null) return null

      const lines: string[] = []
      if (field.rules.length > 0) {
        bindField()
        lines.push(
          `if (typeof ${value} !== 'object' || ${value} === null) throw new Failure('Packet is invalid')`,
          `const rr_${tag} = ${owner}.breach(${value})`,
          `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
        )
      }

      lines.push(`${helper}(${value})`)
      return lines.join('\n')
    }

    if (DiscriminatedField.is(field)) {
      const cases: string[] = []
      for (const entry of field.entries) {
        const helper = BinaryShape.emitNestedWriteHelper(entry.type, context)
        if (helper === null) return null

        cases.push(`case ${String(entry.index)}: ${helper}(${value}); break`)
      }

      bindField()
      const entryVar = `de_${tag}`
      return fuse(
        `const ${entryVar} = ${owner}.of(${value})\nif (${entryVar} === null) throw new Failure('Variant is unknown')`,
        [
          `target[at++] = ${entryVar}.index`,
          `switch (${entryVar}.index) {`,
          ...cases,
          '}',
        ].join('\n'),
      )
    }

    return null
  }

  /**
   * Emits or reuses a direct byte writer helper for a nested packet class
   * @param type nested packet class
   * @param context compilation state
   */
  private static emitNestedWriteHelper(
    type: SchemaType<unknown>,
    context: DirectWriteContext,
  ): string | null {
    const existing = context.helperNames.get(type)
    if (existing !== undefined) return existing

    const helperId = context.nextHelper++
    const helper = `wn_${String(helperId)}`
    context.helperNames.set(type, helper)

    const nestedSchema = type.schema
    const schemaParam = `ns_${String(helperId)}`
    if (nestedSchema.rules.length > 0) {
      context.parameters.push(schemaParam)
      context.values.push(nestedSchema)
    }

    const nestedSteps: string[] = [
      "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
      `if (depth >= ${String(BinaryShape.deepest)}) throw new Failure('Value is too deep')`,
      'depth += 1',
    ]
    if (nestedSchema.rules.length > 0) {
      nestedSteps.push(
        `const nr = ${schemaParam}.breach(packet)`,
        'if (nr !== null) throw new Failure(nr)',
      )
    }

    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const key = Compiled.key(entry.name)
      const fieldVar = `nv_${String(helperId)}_${String(index)}`
      const step = BinaryShape.emitDirectWrite(
        entry.field,
        fieldVar,
        `n${String(helperId)}_${String(index)}`,
        context,
      )
      if (step === null) return null

      nestedSteps.push(`const ${fieldVar} = packet[${key}]`)
      if (step.length > 0) nestedSteps.push(step)
    }

    nestedSteps.push('depth -= 1')
    context.helpers.push(
      [`function ${helper}(packet) {`, ...nestedSteps, '}'].join('\n'),
    )
    return helper
  }

  /**
   * Byte width of a fixed-size integer kind, or null
   * @param kind number field kind
   */
  private static integerWidth(kind: NumberKind): 1 | 2 | 4 | null {
    if (kind === 'int8' || kind === 'uint8') return 1
    if (kind === 'int16' || kind === 'uint16') return 2
    if (kind === 'int32' || kind === 'uint32') return 4
    return null
  }

  /**
   * Statements reading a fixed-size integer straight off bytes
   * @param kind number field kind
   * @param value local variable to receive it
   * @param little whether multi-byte numbers are little endian
   * @param checked whether a coalesced bounds check already covers this field
   */
  private static emitReadInteger(
    kind: NumberKind,
    value: string,
    little: boolean,
    checked = false,
  ): string | null {
    if (kind === 'uint8') {
      return checked
        ? `const ${value} = bytes[at++]`
        : `if (at >= end) throw new Failure('Packet is too short')\nconst ${value} = bytes[at++]`
    }

    if (kind === 'int8') {
      return checked
        ? `const ${value} = (bytes[at++] << 24) >> 24`
        : `if (at >= end) throw new Failure('Packet is too short')\nconst ${value} = (bytes[at++] << 24) >> 24`
    }

    if (kind === 'uint16') {
      const expr = little
        ? 'bytes[at] | (bytes[at + 1] << 8)'
        : '(bytes[at] << 8) | bytes[at + 1]'
      return checked
        ? `const ${value} = ${expr}\nat += 2`
        : `if (at + 2 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 2`
    }

    if (kind === 'int16') {
      const expr = little
        ? '((bytes[at] | (bytes[at + 1] << 8)) << 16) >> 16'
        : '(((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16'
      return checked
        ? `const ${value} = ${expr}\nat += 2`
        : `if (at + 2 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 2`
    }

    if (kind === 'uint32') {
      const expr = little
        ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0'
        : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0'
      return checked
        ? `const ${value} = ${expr}\nat += 4`
        : `if (at + 4 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 4`
    }

    if (kind === 'int32') {
      const expr = little
        ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) | 0'
        : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) | 0'
      return checked
        ? `const ${value} = ${expr}\nat += 4`
        : `if (at + 4 > end) throw new Failure('Packet is too short')\nconst ${value} = ${expr}\nat += 4`
    }

    return null
  }

  /**
   * Statements reading an unsigned length prefix off bytes
   * @param prefix prefix width in bytes
   * @param target local variable to receive the length
   * @param little whether multi-byte numbers are little endian
   * @param checked whether a coalesced bounds check already covers this field
   */
  private static emitReadPrefix(
    prefix: 1 | 2 | 4,
    target: string,
    little: boolean,
    checked = false,
  ): string {
    if (prefix === 1) {
      return checked
        ? `const ${target} = bytes[at++]`
        : `if (at >= end) throw new Failure('Packet is too short')\nconst ${target} = bytes[at++]`
    }

    if (prefix === 2) {
      const expr = little
        ? 'bytes[at] | (bytes[at + 1] << 8)'
        : '(bytes[at] << 8) | bytes[at + 1]'
      return checked
        ? `const ${target} = ${expr}\nat += 2`
        : `if (at + 2 > end) throw new Failure('Packet is too short')\nconst ${target} = ${expr}\nat += 2`
    }

    const expr = little
      ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0'
      : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0'
    return checked
      ? `const ${target} = ${expr}\nat += 4`
      : `if (at + 4 > end) throw new Failure('Packet is too short')\nconst ${target} = ${expr}\nat += 4`
  }

  /**
   * Statements storing an unsigned 1, 2 or 4 byte integer at an offset expression
   * @param at expression for the first target byte index
   * @param width bytes to write
   * @param value expression for the number
   * @param little whether multi-byte numbers are little endian
   */
  private static emitPutInteger(
    at: string,
    width: 1 | 2 | 4,
    value: string,
    little: boolean,
  ): string {
    if (width === 1) return `target[${at}] = ${value}`
    if (width === 2) {
      return little
        ? `target[${at}] = ${value}\ntarget[${at} + 1] = ${value} >>> 8`
        : `target[${at}] = ${value} >>> 8\ntarget[${at} + 1] = ${value}`
    }

    return little
      ? `target[${at}] = ${value}\ntarget[${at} + 1] = ${value} >>> 8\ntarget[${at} + 2] = ${value} >>> 16\ntarget[${at} + 3] = ${value} >>> 24`
      : `target[${at}] = ${value} >>> 24\ntarget[${at} + 1] = ${value} >>> 16\ntarget[${at} + 2] = ${value} >>> 8\ntarget[${at} + 3] = ${value}`
  }

  /**
   * Reader and writer method name for a number width
   * @param kind width and sort of number
   */
  private static numberMethod(kind: NumberKind): string {
    if (kind === 'varint') return 'varInt'
    if (kind === 'varuint') return 'varUint'
    return kind
  }

  /**
   * Condition that fails if a value does not fit a number field
   * @param field the number field
   * @param value local variable holding the value
   */
  private static numberCheck(field: NumberField, value: string): string {
    const min = String(field.min)
    const max = String(field.max)
    if (!field.whole) {
      return `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'uint32') {
      return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'varint' || field.kind === 'varuint') {
      return `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    return `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
  }

  /**
   * Whether a field takes the rest of the packet
   * @param field any field
   */
  private static rest(field: FieldType<unknown>): boolean {
    if (FallbackField.is(field)) return BinaryShape.rest(field.inner)
    if (TransformField.is(field)) return BinaryShape.rest(field.inner)

    return (
      field instanceof BytesField && field.prefix === 0 && field.fixed === null
    )
  }

  /**
   * Fields a tuple, map, union, default or transform holds, or null for anything else
   * @param field any field
   */
  private static inside(
    field: FieldType<unknown>,
  ): readonly FieldType<unknown>[] | null {
    if (FallbackField.is(field)) return [field.inner]
    if (TransformField.is(field)) return [field.inner]
    if (TupleField.is(field)) return field.items
    if (field instanceof MapField) return [field.key, field.value]
    if (field instanceof UnionField) return field.members

    return null
  }

  /**
   * Whether a field holds others, each checked on its own as it's read
   * @param field any field
   */
  private static holder(field: FieldType<unknown>): boolean {
    switch (field.kind) {
      case 'list':
      case 'set':
      case 'tuple':
      case 'map':
      case 'union':
      case 'discriminated':
      case 'optional':
      case 'nested':
      case 'default':
      case 'transform':
        return true
      default:
        return false
    }
  }

  /**
   * Whether a field takes the rest of the packet anywhere inside it
   * @param field any field
   * @param seen packets already looked through
   */
  private static holdsRest(
    field: FieldType<unknown>,
    seen: Set<unknown>,
  ): boolean {
    if (BinaryShape.rest(field)) return true
    if (field instanceof ListField || field instanceof SetField) {
      return BinaryShape.holdsRest(field.item, seen)
    }

    if (field instanceof OptionalField) {
      return BinaryShape.holdsRest(field.inner, seen)
    }

    const inside = BinaryShape.inside(field)
    if (inside !== null) {
      return inside.some((each: FieldType<unknown>): boolean =>
        BinaryShape.holdsRest(each, seen),
      )
    }

    if (DiscriminatedField.is(field)) {
      return field.entries.some((entry: DiscriminatedEntry): boolean => {
        if (seen.has(entry.type)) return false

        seen.add(entry.type)
        return entry.type.schema.entries.some((child: SchemaEntry): boolean =>
          BinaryShape.holdsRest(child.field, seen),
        )
      })
    }

    if (!(field instanceof NestedField) || seen.has(field.type)) return false

    seen.add(field.type)
    return field.type.schema.entries.some((entry: SchemaEntry): boolean =>
      BinaryShape.holdsRest(entry.field, seen),
    )
  }

  /**
   * Adds one field's steps
   * @param entry the field and its name
   * @param known shapes compiled so far
   */
  private compile(
    entry: SchemaEntry,
    known: Map<unknown, BinaryShape<unknown>>,
  ): void {
    const cache: WireCache | null = TransformField.is(entry.field)
      ? { has: false, input: undefined, wire: undefined }
      : null
    if (cache !== null) this.caches.push(cache)

    const plain = BinaryShape.plainWriter(entry.field, known)
    this.names.push(entry.name)
    this.reads.push(BinaryShape.reader(entry.field, known))
    this.writes.push(BinaryShape.writer(entry.field, known, cache, plain))
    this.trustedWrites.push(plain)

    const size = BinaryShape.sizer(entry.field, known, cache)
    if (!(
      (entry.field instanceof NumberField &&
        entry.field.kind !== 'varint' &&
        entry.field.kind !== 'varuint') ||
      entry.field instanceof BigIntField ||
      entry.field instanceof QuantizedField ||
      entry.field instanceof BooleanField ||
      entry.field instanceof UuidField ||
      FlagsField.is(entry.field) ||
      entry.field instanceof DateField ||
      ChoiceField.is(entry.field) ||
      entry.field instanceof LiteralField ||
      entry.field instanceof BytesField
    )) {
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
   * Bytes a field takes, or how to bound them from its value
   * @param field what it holds
   * @param known shapes compiled so far
   * @param cache optional wire value slot shared with the writer
   */
  private static sizer(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
    cache: WireCache | null = null,
  ): number | Size {
    if (field instanceof NumberField) return BinaryShape.widths[field.kind]
    if (field instanceof QuantizedField) return field.width
    if (field instanceof BigIntField) return 8
    if (field instanceof BooleanField) return 1
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    if (ChoiceField.is(field)) return field.width
    if (field instanceof TextField) {
      const prefix = field.prefix
      return (value: unknown): number =>
        prefix + (typeof value === 'string' ? 3 * value.length : 0)
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null) return field.fixed

      const prefix = field.prefix
      return (value: unknown): number =>
        prefix + (value instanceof Uint8Array ? value.length : 0)
    }

    if (field instanceof ListField) return BinaryShape.listSizer(field, known)
    if (field instanceof SetField) return BinaryShape.setSizer(field, known)
    if (field instanceof OptionalField) {
      const inner = BinaryShape.sizer(field.inner, known)
      return typeof inner === 'number'
        ? (value: unknown): number => (value === null ? 1 : 1 + inner)
        : (value: unknown): number => (value === null ? 1 : 1 + inner(value))
    }

    if (field instanceof NestedField) {
      const shape = BinaryShape.of<unknown>(field.type, known)
      return (value: unknown): number => {
        if (typeof value !== 'object' || value === null) return 0
        if (BinaryShape.boundDepth >= BinaryShape.deepest) {
          throw new EncoderError('Value is too deep')
        }

        BinaryShape.boundDepth += 1
        try {
          return shape.bound(value)
        } finally {
          BinaryShape.boundDepth -= 1
        }
      }
    }

    if (field instanceof LiteralField) return 0
    if (TupleField.is(field)) return BinaryShape.tupleSizer(field, known)
    if (field instanceof MapField) return BinaryShape.mapSizer(field, known)
    if (field instanceof UnionField) return BinaryShape.unionSizer(field, known)
    if (DiscriminatedField.is(field)) {
      return BinaryShape.discriminatedSizer(field, known)
    }

    if (FallbackField.is(field)) return BinaryShape.sizer(field.inner, known)
    if (TransformField.is(field)) {
      return BinaryShape.transformSizer(field, known, cache)
    }

    return Number.POSITIVE_INFINITY
  }

  /**
   * Fewest bytes a field takes on the wire
   * @param field what it holds
   * @param seen packets being counted further out
   * @param custom bytes to count for each custom field
   */
  private static least(
    field: FieldType<unknown>,
    seen: Set<unknown>,
    custom: number,
  ): number {
    if (field instanceof NumberField) {
      return field.kind === 'varint' || field.kind === 'varuint'
        ? 1
        : BinaryShape.widths[field.kind]
    }

    if (field instanceof BigIntField) return 8
    if (field instanceof QuantizedField) return field.width
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    if (ChoiceField.is(field)) return field.width
    if (field instanceof BytesField) return field.fixed ?? field.prefix
    if (
      field instanceof TextField ||
      field instanceof JsonField ||
      field instanceof ListField ||
      field instanceof SetField ||
      field instanceof MapField
    ) {
      return field.prefix
    }

    if (field instanceof LiteralField) return 0
    if (TupleField.is(field)) {
      return field.items.reduce(
        (total: number, item: FieldType<unknown>): number =>
          total + BinaryShape.least(item, seen, custom),
        0,
      )
    }

    if (FallbackField.is(field) || TransformField.is(field)) {
      return BinaryShape.least(field.inner, seen, custom)
    }

    if (DiscriminatedField.is(field)) {
      let smallest = Number.POSITIVE_INFINITY
      for (const entry of field.entries) {
        if (seen.has(entry.type)) return 1

        seen.add(entry.type)
        const total = entry.type.schema.entries.reduce(
          (sum: number, child: SchemaEntry): number =>
            sum + BinaryShape.least(child.field, seen, custom),
          0,
        )
        seen.delete(entry.type)
        if (total < smallest) smallest = total
      }

      return 1 + (smallest === Number.POSITIVE_INFINITY ? 0 : smallest)
    }

    if (field instanceof NestedField) {
      if (seen.has(field.type)) return 0

      seen.add(field.type)
      const total = field.type.schema.entries.reduce(
        (sum: number, entry: SchemaEntry): number =>
          sum + BinaryShape.least(entry.field, seen, custom),
        0,
      )

      seen.delete(field.type)
      return total
    }

    return field instanceof CustomField ? custom : 1
  }

  /**
   * Fewest bytes one map entry takes
   * @param field the map
   * @param custom bytes to count for each custom field
   */
  private static pair(
    field: MapField<unknown, unknown>,
    custom: number,
  ): number {
    return (
      BinaryShape.least(field.key, new Set<unknown>(), custom) +
      BinaryShape.least(field.value, new Set<unknown>(), custom)
    )
  }

  /**
   * Most bytes a tuple can take
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static tupleSizer(
    field: TupleField<readonly unknown[]>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): number | Size {
    const items = field.items.map((item: FieldType<unknown>): number | Size =>
      BinaryShape.sizer(item, known),
    )

    let fixed = 0
    const sizes: [number, Size][] = []
    for (let index = 0; index < items.length; index++) {
      const size = items[index]
      if (typeof size === 'number') fixed += size
      else if (size !== undefined) sizes.push([index, size])
    }

    if (sizes.length === 0) return fixed

    return (value: unknown): number => {
      if (!Array.isArray(value)) return fixed

      let total = fixed
      for (const [index, size] of sizes) total += size(value[index])
      return total
    }
  }

  /**
   * Most bytes a map can take
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static mapSizer(
    field: MapField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Size {
    const key = BinaryShape.sizer(field.key, known)
    const item = BinaryShape.sizer(field.value, known)
    const prefix = field.prefix

    return (value: unknown): number => {
      if (!(value instanceof Map)) return prefix

      let total = prefix
      for (const [each, entry] of value as Map<unknown, unknown>) {
        total += typeof key === 'number' ? key : key(each)
        total += typeof item === 'number' ? item : item(entry)
      }

      return total
    }
  }

  /**
   * Most bytes a union can take, its index included
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static unionSizer(
    field: UnionField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): number | Size {
    const members = field.members.map(
      (member: FieldType<unknown>): number | Size =>
        BinaryShape.sizer(member, known),
    )

    if (
      members.every((size: number | Size): boolean => typeof size === 'number')
    ) {
      return 1 + Math.max(...(members as number[]))
    }

    return (value: unknown): number => {
      const size = members[field.pick(value)]
      if (size === undefined) return 1

      return 1 + (typeof size === 'number' ? size : size(value))
    }
  }

  /**
   * Most bytes a transformed value takes once it's encoded
   * @param field what it holds
   * @param known shapes compiled so far
   * @param cache optional wire value slot shared with the writer
   */
  private static transformSizer(
    field: TransformField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
    cache: WireCache | null,
  ): number | Size {
    const inner = BinaryShape.sizer(field.inner, known)
    if (typeof inner === 'number') return inner

    return (value: unknown): number => {
      let wire: unknown
      try {
        wire = field.encode(value)
      } catch {
        if (cache !== null) {
          cache.has = false
          cache.input = undefined
          cache.wire = undefined
        }

        return 0
      }

      if (field.inner.refusal(wire) !== null) {
        if (cache !== null) {
          cache.has = false
          cache.input = undefined
          cache.wire = undefined
        }

        return 0
      }

      if (cache !== null) {
        cache.has = true
        cache.input = value
        cache.wire = wire
      }

      return inner(wire)
    }
  }

  /**
   * Most bytes a discriminated field can take, its variant index included
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static discriminatedSizer(
    field: DiscriminatedField<DiscriminatedVariants>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Size {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryShape<unknown> =>
        BinaryShape.of<unknown>(entry.type, known),
    )

    return (value: unknown): number => {
      const entry = field.of(value)
      if (entry === null) return 1

      const shape = shapes[entry.index]
      if (shape === undefined) return 1
      if (BinaryShape.boundDepth >= BinaryShape.deepest) {
        throw new EncoderError('Value is too deep')
      }

      BinaryShape.boundDepth += 1
      try {
        return 1 + shape.bound(value as object)
      } finally {
        BinaryShape.boundDepth -= 1
      }
    }
  }

  /**
   * Bounds a set from its count and items
   * @param field the set
   * @param known shapes compiled so far
   */
  private static setSizer(
    field: SetField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Size {
    const item = BinaryShape.sizer(field.item, known)
    const prefix = field.prefix

    if (typeof item === 'number') {
      return (value: unknown): number =>
        prefix + (value instanceof Set ? value.size * item : 0)
    }

    return (value: unknown): number => {
      if (!(value instanceof Set)) return prefix

      let total = prefix
      for (const each of value as ReadonlySet<unknown>) total += item(each)
      return total
    }
  }

  /**
   * Bounds a list from its count and items
   * @param field the list
   * @param known shapes compiled so far
   */
  private static listSizer(
    field: ListField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Size {
    const item = BinaryShape.sizer(field.item, known)
    const prefix = field.prefix

    if (typeof item === 'number') {
      return (value: unknown): number =>
        prefix + (Array.isArray(value) ? value.length * item : 0)
    }

    return (value: unknown): number => {
      if (!Array.isArray(value)) return prefix

      let total = prefix
      for (const each of value as unknown[]) total += item(each)
      return total
    }
  }

  /**
   * How a field is read, checked as it comes off the wire
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static reader(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const read = BinaryShape.plainReader(field, known)
    if (BinaryShape.holder(field)) {
      if (field.rules.length === 0) return read

      return (reader: PacketReader): unknown => {
        const value = read(reader)
        const reason = field.breach(value)
        if (reason !== null) throw new DecoderError(reason)

        return value
      }
    }

    if (!field.ruled) return read

    return (reader: PacketReader): unknown => {
      const value = read(reader)
      const reason = field.refusal(value)
      if (reason !== null) throw new DecoderError(reason)

      return value
    }
  }

  /**
   * How a field is read, before its rules are checked
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static plainReader(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    if (field instanceof NumberField) return BinaryShape.numberReader(field)
    if (field instanceof QuantizedField) {
      return BinaryShape.quantizedReader(field)
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64'
        ? (reader: PacketReader): bigint => reader.int64()
        : (reader: PacketReader): bigint => reader.uint64()
    }

    if (field instanceof BooleanField) return BinaryShape.flag
    if (field instanceof TextField) {
      const prefix = field.prefix
      return (reader: PacketReader): string => reader.string(prefix)
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null) {
        const size = field.fixed
        return (reader: PacketReader): Uint8Array => reader.bytes(size)
      }

      const prefix = field.prefix
      if (prefix === 0) {
        return (reader: PacketReader): Uint8Array => reader.rest()
      }

      return (reader: PacketReader): Uint8Array => reader.blob(prefix)
    }

    if (field instanceof UuidField) {
      return (reader: PacketReader): string =>
        UuidField.readBytes(reader.bytes(UuidField.byteLength), 0)
    }

    if (FlagsField.is(field)) return BinaryShape.flagsReader(field)
    if (field instanceof DateField) return BinaryShape.dateReader(field)
    if (ChoiceField.is(field)) return BinaryShape.choiceReader(field)
    if (field instanceof ListField) return BinaryShape.listReader(field, known)
    if (field instanceof SetField) return BinaryShape.setReader(field, known)
    if (field instanceof OptionalField) {
      const inner = BinaryShape.reader(field.inner, known)
      return (reader: PacketReader): unknown =>
        BinaryShape.flag(reader) ? inner(reader) : null
    }

    if (field instanceof NestedField) {
      const shape = BinaryShape.of<unknown>(field.type, known)
      return (reader: PacketReader): unknown => {
        reader.enter()
        try {
          return shape.read(reader)
        } finally {
          reader.leave()
        }
      }
    }

    if (field instanceof LiteralField) {
      const value: unknown = field.value
      return (): unknown => value
    }

    if (TupleField.is(field)) {
      const items = field.items.map((item: FieldType<unknown>): Read =>
        BinaryShape.reader(item, known),
      )
      return (reader: PacketReader): unknown[] =>
        items.map((item: Read): unknown => item(reader))
    }

    if (field instanceof MapField) return BinaryShape.mapReader(field, known)
    if (field instanceof UnionField) {
      return BinaryShape.unionReader(field, known)
    }

    if (DiscriminatedField.is(field)) {
      return BinaryShape.discriminatedReader(field, known)
    }
    if (field instanceof JsonField) return BinaryShape.jsonReader(field)
    if (FallbackField.is(field)) return BinaryShape.reader(field.inner, known)
    if (TransformField.is(field)) {
      return BinaryShape.transformReader(field, known)
    }

    if (field instanceof CustomField && field.options.read !== undefined) {
      return field.options.read
    }

    throw new Error('Field has no binary form')
  }

  /**
   * Reads a map, refusing repeated keys
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static mapReader(
    field: MapField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const key = BinaryShape.reader(field.key, known)
    const item = BinaryShape.reader(field.value, known)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BinaryShape.pair(field, 1)
    if (least === 0) throw new Error('Map entries take no bytes')

    const trusting = BinaryShape.pair(field, 0) === 0

    return (reader: PacketReader): Map<unknown, unknown> => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('Map is too short')
      if (count > max || count * least > reader.remaining) {
        throw new DecoderError('Map is too long')
      }

      const entries = new Map<unknown, unknown>()
      for (let index = 0; index < count; index++) {
        const before = reader.remaining
        const each = key(reader)
        if (each === '__proto__') throw new DecoderError('Key is invalid')
        if (entries.has(each)) throw new DecoderError('Key is repeated')

        entries.set(each, item(reader))
        if (trusting && reader.remaining === before) {
          throw new DecoderError('Map entry is empty')
        }
      }

      return entries
    }
  }

  /**
   * Reads a union's index, then that member
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static unionReader(
    field: UnionField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const members = field.members.map((member: FieldType<unknown>): Read =>
      BinaryShape.reader(member, known),
    )

    return (reader: PacketReader): unknown => {
      const member = members[reader.uint8()]
      if (member === undefined) throw new DecoderError('Union is invalid')

      return member(reader)
    }
  }

  /**
   * Reads the wire value, then turns it into the packet's
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static transformReader(
    field: TransformField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const inner = BinaryShape.reader(field.inner, known)
    const decode = field.decode

    return (reader: PacketReader): unknown => {
      const wire = inner(reader)

      let value: unknown
      try {
        value = decode(wire)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }

      if (field.wireFault(value) !== null) {
        throw new DecoderError('Field is invalid')
      }

      return value
    }
  }

  /**
   * Reads JSON text after its length
   * @param field what it holds
   */
  private static jsonReader(field: JsonField): Read {
    const prefix = field.prefix
    const depth = field.depth

    return (reader: PacketReader): unknown => {
      const text = reader.string(prefix)
      JsonField.scan(text, depth, 'Value is too deep')

      try {
        return JSON.parse(text)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }
    }
  }

  /**
   * How a number is read for its width
   * @param field the number
   */
  private static numberReader(field: NumberField): Read {
    switch (field.kind) {
      case 'int8':
        return (reader: PacketReader): number => reader.int8()
      case 'uint8':
        return (reader: PacketReader): number => reader.uint8()
      case 'int16':
        return (reader: PacketReader): number => reader.int16()
      case 'uint16':
        return (reader: PacketReader): number => reader.uint16()
      case 'int32':
        return (reader: PacketReader): number => reader.int32()
      case 'uint32':
        return (reader: PacketReader): number => reader.uint32()
      case 'float32':
        return (reader: PacketReader): number => reader.float32()
      case 'float64':
        return (reader: PacketReader): number => reader.float64()
      case 'varint':
        return (reader: PacketReader): number => reader.varInt()
      case 'varuint':
        return (reader: PacketReader): number => reader.varUint()
    }
  }

  /**
   * How a field is written, after its rules are checked
   * @param field what it holds
   * @param known shapes compiled so far
   * @param cache optional wire value slot shared with the sizer
   * @param plain prebuilt unchecked writer, or null
   */
  private static writer(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
    cache: WireCache | null = null,
    plain: Write | null = null,
  ): Write {
    if (TransformField.is(field)) {
      return BinaryShape.transformWriter(field, known, cache)
    }

    const write = plain ?? BinaryShape.plainWriter(field, known)
    if (field.kind === 'nested') {
      return (value: unknown, writer: PacketWriter): void => {
        if (typeof value !== 'object' || value === null) {
          throw new EncoderError('Packet is invalid')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    if (field.kind === 'union') {
      return (value: unknown, writer: PacketWriter): void => {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    if (DiscriminatedField.is(field)) {
      return (value: unknown, writer: PacketWriter): void => {
        if (field.of(value) === null) {
          throw new EncoderError('Variant is unknown')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    return (value: unknown, writer: PacketWriter): void => {
      const reason = field.refusal(value)
      if (reason !== null) throw new EncoderError(reason)

      write(value, writer)
    }
  }

  /**
   * How a field is written, once its value is known to fit
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static plainWriter(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    if (field instanceof NumberField) return BinaryShape.numberWriter(field)
    if (field instanceof QuantizedField) {
      return BinaryShape.quantizedWriter(field)
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64'
        ? (value: unknown, writer: PacketWriter): void => {
            writer.int64(value as bigint)
          }
        : (value: unknown, writer: PacketWriter): void => {
            writer.uint64(value as bigint)
          }
    }

    if (field instanceof BooleanField) {
      return (value: unknown, writer: PacketWriter): void => {
        writer.boolean(value as boolean)
      }
    }

    if (field instanceof TextField) {
      const prefix = field.prefix
      return (value: unknown, writer: PacketWriter): void => {
        writer.string(value as string, prefix)
      }
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null || field.prefix === 0) {
        return (value: unknown, writer: PacketWriter): void => {
          writer.bytes(value as Uint8Array)
        }
      }

      const prefix = field.prefix
      return (value: unknown, writer: PacketWriter): void => {
        writer.blob(value as Uint8Array, prefix)
      }
    }

    if (field instanceof UuidField) {
      return (value: unknown, writer: PacketWriter): void => {
        if (
          typeof value !== 'string' ||
          !UuidField.writeBytes(value, BinaryShape.uuidBytes, 0)
        ) {
          throw new EncoderError('UUID is invalid')
        }

        writer.bytes(BinaryShape.uuidBytes)
      }
    }

    if (FlagsField.is(field)) return BinaryShape.flagsWriter(field)
    if (field instanceof DateField) {
      return (value: unknown, writer: PacketWriter): void => {
        writer.int64(BigInt((value as Date).getTime()))
      }
    }

    if (ChoiceField.is(field)) return BinaryShape.choiceWriter(field)
    if (field instanceof ListField) return BinaryShape.listWriter(field, known)
    if (field instanceof SetField) return BinaryShape.setWriter(field, known)
    if (field instanceof OptionalField) {
      const inner = BinaryShape.plainWriter(field.inner, known)
      return (value: unknown, writer: PacketWriter): void => {
        writer.boolean(value !== null)
        if (value !== null) inner(value, writer)
      }
    }

    if (field instanceof NestedField) {
      const shape = BinaryShape.of<unknown>(field.type, known)
      return (value: unknown, writer: PacketWriter): void => {
        if (BinaryShape.encodeDepth >= BinaryShape.deepest) {
          throw new EncoderError('Value is too deep')
        }

        BinaryShape.encodeDepth += 1
        try {
          shape.write(value as object, writer)
        } finally {
          BinaryShape.encodeDepth -= 1
        }
      }
    }

    if (field instanceof LiteralField) {
      return (): void => {
        return
      }
    }

    if (TupleField.is(field)) {
      const items = field.items.map((item: FieldType<unknown>): Write =>
        BinaryShape.plainWriter(item, known),
      )
      return (value: unknown, writer: PacketWriter): void => {
        const values = value as readonly unknown[]
        for (let index = 0; index < items.length; index++) {
          items[index]?.(values[index], writer)
        }
      }
    }

    if (field instanceof MapField) return BinaryShape.mapWriter(field, known)
    if (field instanceof UnionField) {
      return BinaryShape.unionWriter(field, known)
    }

    if (DiscriminatedField.is(field)) {
      return BinaryShape.discriminatedWriter(field, known)
    }
    if (field instanceof JsonField) {
      const prefix = field.prefix
      return (value: unknown, writer: PacketWriter): void => {
        writer.string(JSON.stringify(value), prefix)
      }
    }

    if (FallbackField.is(field)) {
      return BinaryShape.plainWriter(field.inner, known)
    }

    if (TransformField.is(field)) {
      const inner = BinaryShape.plainWriter(field.inner, known)
      const encode = field.encode
      return (value: unknown, writer: PacketWriter): void => {
        inner(encode(value), writer)
      }
    }

    if (field instanceof CustomField && field.options.write !== undefined) {
      return field.options.write as Write
    }

    throw new Error('Field has no binary form')
  }

  /**
   * Encodes a value once, checks both forms, then writes the wire form
   * @param field what it holds
   * @param known shapes compiled so far
   * @param cache optional wire value slot shared with the sizer
   */
  private static transformWriter(
    field: TransformField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
    cache: WireCache | null,
  ): Write {
    const inner = BinaryShape.plainWriter(field.inner, known)
    if (cache === null) {
      return (value: unknown, writer: PacketWriter): void => {
        inner(field.toWire(value), writer)
      }
    }

    return (value: unknown, writer: PacketWriter): void => {
      let wire: unknown
      if (cache.has && Object.is(cache.input, value)) {
        wire = cache.wire
        cache.has = false
        cache.input = undefined
        cache.wire = undefined
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      } else {
        cache.has = false
        cache.input = undefined
        cache.wire = undefined
        wire = field.toWire(value)
      }

      inner(wire, writer)
    }
  }

  /**
   * Writes a map's count, then each key and value
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static mapWriter(
    field: MapField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    const key = BinaryShape.plainWriter(field.key, known)
    const item = BinaryShape.plainWriter(field.value, known)
    const prefix = field.prefix

    return (value: unknown, writer: PacketWriter): void => {
      const entries = value as ReadonlyMap<unknown, unknown>

      writer.size(prefix, entries.size)
      for (const [each, entry] of entries) {
        key(each, writer)
        item(entry, writer)
      }
    }
  }

  /**
   * Writes the index of the member a value fits, then the value
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static unionWriter(
    field: UnionField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    const members = field.members.map((member: FieldType<unknown>): Write =>
      BinaryShape.plainWriter(member, known),
    )

    return (value: unknown, writer: PacketWriter): void => {
      const index = field.pick(value)
      const member = members[index]
      if (member === undefined) {
        throw new EncoderError('Value matches no member')
      }

      writer.uint8(index)
      member(value, writer)
    }
  }

  /**
   * How a number is written for its width
   * @param field the number
   */
  private static numberWriter(field: NumberField): Write {
    switch (field.kind) {
      case 'int8':
        return (value: unknown, writer: PacketWriter): void => {
          writer.int8(value as number)
        }
      case 'uint8':
        return (value: unknown, writer: PacketWriter): void => {
          writer.uint8(value as number)
        }
      case 'int16':
        return (value: unknown, writer: PacketWriter): void => {
          writer.int16(value as number)
        }
      case 'uint16':
        return (value: unknown, writer: PacketWriter): void => {
          writer.uint16(value as number)
        }
      case 'int32':
        return (value: unknown, writer: PacketWriter): void => {
          writer.int32(value as number)
        }
      case 'uint32':
        return (value: unknown, writer: PacketWriter): void => {
          writer.uint32(value as number)
        }
      case 'float32':
        return (value: unknown, writer: PacketWriter): void => {
          writer.float32(value as number)
        }
      case 'float64':
        return (value: unknown, writer: PacketWriter): void => {
          writer.float64(value as number)
        }
      case 'varint':
        return (value: unknown, writer: PacketWriter): void => {
          writer.varInt(value as number)
        }
      case 'varuint':
        return (value: unknown, writer: PacketWriter): void => {
          writer.varUint(value as number)
        }
    }
  }

  /**
   * Reads a packed quantised index and expands it to a float
   * @param field the quantised field
   */
  private static quantizedReader(field: QuantizedField): Read {
    const width = field.width
    const steps = field.steps

    return (reader: PacketReader): number => {
      const raw =
        width === 1
          ? reader.uint8()
          : width === 2
            ? reader.uint16()
            : reader.uint32()
      if (raw > steps) throw new DecoderError('Number is out of range')

      return field.unpack(raw)
    }
  }

  /**
   * Packs a float into an unsigned step index and writes it
   * @param field the quantised field
   */
  private static quantizedWriter(field: QuantizedField): Write {
    const width = field.width

    return (value: unknown, writer: PacketWriter): void => {
      const raw = field.pack(value as number)
      if (width === 1) writer.uint8(raw)
      else if (width === 2) writer.uint16(raw)
      else writer.uint32(raw)
    }
  }

  /**
   * Reads a choice's index and hands back its name
   * @param field the choice
   */
  private static choiceReader(field: ChoiceField<string>): Read {
    const names = field.names
    const wide = field.width === 2

    return (reader: PacketReader): string => {
      const name = names[wide ? reader.uint16() : reader.uint8()]
      if (name === undefined) throw new DecoderError('Choice is unknown')

      return name
    }
  }

  /**
   * Writes a choice's index
   * @param field the choice
   */
  private static choiceWriter(field: ChoiceField<string>): Write {
    const wide = field.width === 2

    return (value: unknown, writer: PacketWriter): void => {
      const index = field.indexOf(value as string)
      if (wide) writer.uint16(index)
      else writer.uint8(index)
    }
  }

  /**
   * Reads a count, then that many items, refusing counts the packet can't hold
   * @param field the list
   * @param known shapes compiled so far
   */
  private static listReader(
    field: ListField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const item = BinaryShape.reader(field.item, known)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BinaryShape.least(field.item, new Set<unknown>(), 1)
    if (least === 0) throw new Error('List items take no bytes')

    const trusting = BinaryShape.least(field.item, new Set<unknown>(), 0) === 0

    return (reader: PacketReader): unknown[] => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('List is too short')
      if (count > max || count * least > reader.remaining) {
        throw new DecoderError('List is too long')
      }

      const items = new Array<unknown>(count)
      if (!trusting) {
        for (let index = 0; index < count; index++) items[index] = item(reader)
        return items
      }

      for (let index = 0; index < count; index++) {
        const before = reader.remaining
        items[index] = item(reader)
        if (reader.remaining === before) {
          throw new DecoderError('List item is empty')
        }
      }

      return items
    }
  }

  /**
   * Reads a packed bitmask and unpacks it to a flag map
   * @param field the flags field
   */
  private static flagsReader(field: FlagsField<string>): Read {
    const width = field.width
    const validMask = field.validMask

    return (reader: PacketReader): unknown => {
      const mask =
        width === 1
          ? reader.uint8()
          : width === 2
            ? reader.uint16()
            : reader.uint32()
      if (((mask >>> 0) & ~validMask) !== 0) {
        throw new DecoderError('Flags are invalid')
      }

      return field.unpack(mask)
    }
  }

  /**
   * Packs a flag map into an unsigned bitmask and writes it
   * @param field the flags field
   */
  private static flagsWriter(field: FlagsField<string>): Write {
    const width = field.width

    return (value: unknown, writer: PacketWriter): void => {
      const mask = field.pack(value)
      if (mask < 0) throw new EncoderError('Flags are invalid')

      if (width === 1) writer.uint8(mask)
      else if (width === 2) writer.uint16(mask)
      else writer.uint32(mask)
    }
  }

  /**
   * Reads an epoch millisecond timestamp and checks its bounds
   * @param field the date field
   */
  private static dateReader(field: DateField): Read {
    const minBig = BigInt(field.minMs)
    const maxBig = BigInt(field.maxMs)

    return (reader: PacketReader): Date => {
      const raw = reader.int64()
      if (raw < minBig || raw > maxBig) {
        throw new DecoderError('Date is out of range')
      }

      return new Date(Number(raw))
    }
  }

  /**
   * Reads a variant index, then that variant packet
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static discriminatedReader(
    field: DiscriminatedField<DiscriminatedVariants>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryShape<unknown> =>
        BinaryShape.of<unknown>(entry.type, known),
    )

    return (reader: PacketReader): unknown => {
      const shape = shapes[reader.uint8()]
      if (shape === undefined) throw new DecoderError('Variant is unknown')

      reader.enter()
      try {
        return shape.read(reader)
      } finally {
        reader.leave()
      }
    }
  }

  /**
   * Writes a variant's index, then its packet fields
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static discriminatedWriter(
    field: DiscriminatedField<DiscriminatedVariants>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryShape<unknown> =>
        BinaryShape.of<unknown>(entry.type, known),
    )

    return (value: unknown, writer: PacketWriter): void => {
      const entry = field.of(value)
      if (entry === null) throw new EncoderError('Variant is unknown')

      const shape = shapes[entry.index]
      if (shape === undefined) throw new EncoderError('Variant is unknown')
      if (BinaryShape.encodeDepth >= BinaryShape.deepest) {
        throw new EncoderError('Value is too deep')
      }

      writer.uint8(entry.index)
      BinaryShape.encodeDepth += 1
      try {
        shape.write(value as object, writer)
      } finally {
        BinaryShape.encodeDepth -= 1
      }
    }
  }

  /**
   * Reads a count, then that many distinct items
   * @param field the set
   * @param known shapes compiled so far
   */
  private static setReader(
    field: SetField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Read {
    const item = BinaryShape.reader(field.item, known)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BinaryShape.least(field.item, new Set<unknown>(), 1)
    if (least === 0) throw new Error('Set items take no bytes')

    const trusting = BinaryShape.least(field.item, new Set<unknown>(), 0) === 0

    return (reader: PacketReader): Set<unknown> => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('Set is too short')
      if (count > max || count * least > reader.remaining) {
        throw new DecoderError('Set is too long')
      }

      const items = new Set<unknown>()
      for (let index = 0; index < count; index++) {
        const before = reader.remaining
        const each = item(reader)
        if (items.has(each)) throw new DecoderError('Item is repeated')

        items.add(each)
        if (trusting && reader.remaining === before) {
          throw new DecoderError('Set item is empty')
        }
      }

      return items
    }
  }

  /**
   * Writes a set's count, then each item
   * @param field the set
   * @param known shapes compiled so far
   */
  private static setWriter(
    field: SetField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    const item = BinaryShape.plainWriter(field.item, known)
    const prefix = field.prefix

    return (value: unknown, writer: PacketWriter): void => {
      const items = value as ReadonlySet<unknown>

      writer.size(prefix, items.size)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Writes a count, then each item
   * @param field the list
   * @param known shapes compiled so far
   */
  private static listWriter(
    field: ListField<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    const item = BinaryShape.plainWriter(field.item, known)
    const prefix = field.prefix

    return (value: unknown, writer: PacketWriter): void => {
      const items = value as readonly unknown[]

      writer.size(prefix, items.length)
      for (const each of items) item(each, writer)
    }
  }
}
