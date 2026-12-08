import { DecoderError, EncoderError } from '@netifyjs/netify'

import { Compiled } from '../../compiled/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { CustomField } from '../../field/custom/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { JsonField } from '../../field/json/index.ts'
import { ListField } from '../../field/list/index.ts'
import { LiteralField } from '../../field/literal/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { NumberField, type NumberKind } from '../../field/number/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { TextField } from '../../field/text/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UnionField } from '../../field/union/index.ts'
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
 * A packet's schema turned into binary read and write steps
 * @class
 */
export class BinaryShape<P> {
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
   * @param type the packet class it builds
   */
  private constructor(type: SchemaType<P>) {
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

    if (field instanceof TextField && field.pattern === null) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')\nwriter.string(${value}, ${String(field.prefix)})`
    }

    if (field instanceof BytesField) {
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const call =
        field.prefix === 0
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

    return field instanceof BytesField && field.prefix === 0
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
      case 'tuple':
      case 'map':
      case 'union':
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
    if (field instanceof ListField) {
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
    this.names.push(entry.name)
    this.reads.push(BinaryShape.reader(entry.field, known))
    this.writes.push(BinaryShape.writer(entry.field, known))

    const size = BinaryShape.sizer(entry.field, known)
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
   */
  private static sizer(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): number | Size {
    if (field instanceof NumberField) return BinaryShape.widths[field.kind]
    if (field instanceof BigIntField) return 8
    if (field instanceof BooleanField) return 1
    if (ChoiceField.is(field)) return field.width
    if (field instanceof TextField) {
      const prefix = field.prefix
      return (value: unknown): number =>
        prefix + (typeof value === 'string' ? 3 * value.length : 0)
    }

    if (field instanceof BytesField) {
      const prefix = field.prefix
      return (value: unknown): number =>
        prefix + (value instanceof Uint8Array ? value.length : 0)
    }

    if (field instanceof ListField) return BinaryShape.listSizer(field, known)
    if (field instanceof OptionalField) {
      const inner = BinaryShape.sizer(field.inner, known)
      return typeof inner === 'number'
        ? (value: unknown): number => (value === null ? 1 : 1 + inner)
        : (value: unknown): number => (value === null ? 1 : 1 + inner(value))
    }

    if (field instanceof NestedField) {
      const shape = BinaryShape.of<unknown>(field.type, known)
      return (value: unknown): number =>
        typeof value === 'object' && value !== null ? shape.bound(value) : 0
    }

    if (field instanceof LiteralField) return 0
    if (TupleField.is(field)) return BinaryShape.tupleSizer(field, known)
    if (field instanceof MapField) return BinaryShape.mapSizer(field, known)
    if (field instanceof UnionField) return BinaryShape.unionSizer(field, known)
    if (FallbackField.is(field)) return BinaryShape.sizer(field.inner, known)
    if (TransformField.is(field)) {
      return BinaryShape.transformSizer(field, known)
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
    if (ChoiceField.is(field)) return field.width
    if (
      field instanceof TextField ||
      field instanceof BytesField ||
      field instanceof JsonField ||
      field instanceof ListField ||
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
   */
  private static transformSizer(
    field: TransformField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): number | Size {
    const inner = BinaryShape.sizer(field.inner, known)
    if (typeof inner === 'number') return inner

    return (value: unknown): number => {
      const found = field.wireOf(value)
      return typeof found === 'string' ? 0 : inner(found.wire)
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
      const prefix = field.prefix
      if (prefix === 0)
        return (reader: PacketReader): Uint8Array => reader.rest()
      return (reader: PacketReader): Uint8Array => reader.blob(prefix)
    }

    if (ChoiceField.is(field)) return BinaryShape.choiceReader(field)
    if (field instanceof ListField) return BinaryShape.listReader(field, known)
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
    if (field instanceof UnionField)
      return BinaryShape.unionReader(field, known)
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

      if (typeof field.wireOf(value) === 'string') {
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

    return (reader: PacketReader): unknown => {
      const text = reader.string(prefix)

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
   */
  private static writer(
    field: FieldType<unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    if (TransformField.is(field)) {
      return BinaryShape.transformWriter(field, known)
    }

    const write = BinaryShape.plainWriter(field, known)
    if (field.kind === 'nested' || field.kind === 'union') {
      return (value: unknown, writer: PacketWriter): void => {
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
      const prefix = field.prefix
      if (prefix === 0) {
        return (value: unknown, writer: PacketWriter): void => {
          writer.bytes(value as Uint8Array)
        }
      }

      return (value: unknown, writer: PacketWriter): void => {
        writer.blob(value as Uint8Array, prefix)
      }
    }

    if (ChoiceField.is(field)) return BinaryShape.choiceWriter(field)
    if (field instanceof ListField) return BinaryShape.listWriter(field, known)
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
        shape.write(value as object, writer)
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
    if (field instanceof UnionField)
      return BinaryShape.unionWriter(field, known)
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
   */
  private static transformWriter(
    field: TransformField<unknown, unknown>,
    known: Map<unknown, BinaryShape<unknown>>,
  ): Write {
    const inner = BinaryShape.plainWriter(field.inner, known)

    return (value: unknown, writer: PacketWriter): void => {
      const found = field.wireOf(value)
      if (typeof found === 'string') throw new EncoderError(found)

      const reason = field.breach(value)
      if (reason !== null) throw new EncoderError(reason)

      inner(found.wire, writer)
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
