import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { PacketReader } from '../binary/reader/index.ts'
import { BinaryShape } from '../binary/shape/index.ts'
import { PacketWriter } from '../binary/writer/index.ts'
import { Compiled } from '../compiled/index.ts'
import type { FieldType } from '../field/base/index.ts'
import { BytesField } from '../field/bytes/index.ts'
import { DateField } from '../field/date/index.ts'
import { DiscriminatedField } from '../field/discriminated/index.ts'
import { FallbackField } from '../field/fallback/index.ts'
import { FlagsField } from '../field/flags/index.ts'
import { ListField } from '../field/list/index.ts'
import { MapField } from '../field/map/index.ts'
import { NestedField } from '../field/nested/index.ts'
import { OptionalField } from '../field/optional/index.ts'
import { QuantizedField } from '../field/quantized/index.ts'
import { SetField } from '../field/set/index.ts'
import { TransformField } from '../field/transform/index.ts'
import { TupleField } from '../field/tuple/index.ts'
import { UnionField } from '../field/union/index.ts'
import { Packet } from '../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../schema/index.ts'

/**
 * Compares two values for a single schema field
 */
type FieldEqual = (left: unknown, right: unknown) => boolean

/**
 * Positional constructor for a plain packet subclass
 */
type PacketMaker<P> = new (...values: unknown[]) => P

/**
 * Compiled sparse patch decoder constructing a packet directly
 */
type DeltaApplier<P> = (
  base: P,
  mask: number,
  shape: BinaryShape<P>,
  reader: PacketReader,
) => P

/**
 * Compiled partial field overlay constructing a packet directly
 */
type DeltaMerger<P> = (base: P, changes: Partial<P>) => P

/**
 * Dirty-field bitmask delta encoder and decoder over a packet schema
 * @class
 */
export class DeltaCodec<P extends object> {
  /**
   * Wire header byte marking a full state snapshot
   */
  private static readonly fullMode: number = 0x01

  /**
   * Wire header byte marking a sparse delta patch
   */
  private static readonly deltaMode: number = 0x00

  /**
   * Most schema fields supported in one bitmask
   */
  private static readonly maxFields: number = 32

  /**
   * Maximum encoded snapshot or patch byte size
   */
  private static readonly writerLimit: number = 16 * 1024 * 1024

  /**
   * Maximum nesting depth inspected during fallback equality checks
   */
  private static readonly maxEqualDepth: number = 64

  /**
   * Bitmask byte width on the wire
   */
  public readonly maskWidth: 1 | 2 | 4

  /**
   * Bitmask covering every declared field bit
   */
  public readonly validMask: number

  /**
   * Packet class this codec encodes and reconstructs
   */
  private readonly type: SchemaType<P>

  /**
   * Schema entries in wire order
   */
  private readonly entries: readonly SchemaEntry[]

  /**
   * Compiled binary shape for the packet schema
   */
  private readonly shape: BinaryShape<P>

  /**
   * Positional constructor for plain packet subclasses, or null
   */
  private readonly maker: PacketMaker<P> | null

  /**
   * Compiled sparse patch applier for plain packet subclasses, or null
   */
  private readonly applier: DeltaApplier<P> | null

  /**
   * Compiled partial overlay builder for plain packet subclasses, or null
   */
  private readonly merger: DeltaMerger<P> | null

  /**
   * Reusable positional scratch array used as a fallback under strict CSP, or null
   */
  private readonly scratch: unknown[] | null

  /**
   * Equality comparators aligned with schema entries
   */
  private readonly comparators: readonly FieldEqual[]

  /**
   * Reused big-endian writer for snapshots and patches
   */
  private readonly writer: PacketWriter

  /**
   * Reused big-endian reader for decoding snapshots and patches
   */
  private readonly reader: PacketReader

  /**
   * Reused byte buffer wrapper for zero-allocation decode setup
   */
  private readonly buffer: ByteBuf

  /**
   * @param type packet class carrying the schema
   * @param shape compiled binary shape
   * @param maskWidth bitmask byte width on the wire
   * @param validMask bitmask covering every declared field bit
   * @param comparators field equality functions in schema order
   */
  private constructor(
    type: SchemaType<P>,
    shape: BinaryShape<P>,
    maskWidth: 1 | 2 | 4,
    validMask: number,
    comparators: readonly FieldEqual[],
  ) {
    const maker = Packet.maker<P>(type) as PacketMaker<P> | null
    const applier =
      maker === null
        ? null
        : DeltaCodec.buildApplier<P>(type.schema.entries, maker)
    const merger =
      maker === null
        ? null
        : DeltaCodec.buildMerger<P>(type.schema.entries, maker)

    this.type = type
    this.entries = type.schema.entries
    this.shape = shape
    this.maskWidth = maskWidth
    this.validMask = validMask
    this.maker = maker
    this.applier = applier
    this.merger = merger
    this.scratch =
      maker !== null && (applier === null || merger === null)
        ? new Array<unknown>(type.schema.entries.length)
        : null
    this.comparators = comparators
    this.writer = new PacketWriter(DeltaCodec.writerLimit, 'big')
    this.reader = new PacketReader('big')
    this.buffer = ByteBuf.wrap(new Uint8Array(0))
  }

  /**
   * Compiles a delta codec for a packet class with 1 to 32 binary fields
   * @param type packet class carrying the schema
   */
  public static of<P extends object>(type: SchemaType<P>): DeltaCodec<P> {
    const entries = type.schema.entries
    const count = entries.length
    if (count === 0) throw new RangeError('Delta schema has no fields')
    if (count > DeltaCodec.maxFields) {
      throw new RangeError('Delta schema has too many fields')
    }

    const refusal = BinaryShape.refusal(type)
    if (refusal !== null) throw new RangeError(refusal)

    let shape: BinaryShape<P>
    try {
      shape = BinaryShape.of<P>(type)
    } catch (cause) {
      throw new RangeError(
        cause instanceof Error ? cause.message : 'Schema has no binary form',
        { cause },
      )
    }

    const maskWidth: 1 | 2 | 4 = count <= 8 ? 1 : count <= 16 ? 2 : 4
    const validMask = count === 32 ? 0xffffffff : ((1 << count) - 1) >>> 0
    const seen = new Map<unknown, FieldEqual>()
    const comparators = entries.map((entry: SchemaEntry): FieldEqual =>
      DeltaCodec.comparator(entry.field, seen),
    )

    return new DeltaCodec<P>(type, shape, maskWidth, validMask, comparators)
  }

  /**
   * Encodes every schema field as a full state snapshot
   * @param state packet instance to serialise
   */
  public encodeFull(state: P): Uint8Array {
    this.writer.start(1)
    this.writer.put(0, 1, DeltaCodec.fullMode)
    try {
      this.shape.write(state, this.writer)
    } finally {
      this.shape.clearCaches()
    }

    return this.writer.copy()
  }

  /**
   * Encodes only fields changed between two states, or null if identical
   * @param previous baseline packet state
   * @param next updated packet state
   */
  public encodeDiff(previous: P, next: P): Uint8Array | null {
    const reason = this.type.schema.refusal(next)
    if (reason !== null) throw new EncoderError(reason)

    const entries = this.entries
    const previousRecord = previous as Readonly<Record<string, unknown>>
    const nextRecord = next as Readonly<Record<string, unknown>>
    let mask = 0

    this.writer.start(1 + this.maskWidth)
    try {
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index]
        const equal = this.comparators[index]
        if (entry === undefined || equal === undefined) continue

        const nextValue = nextRecord[entry.name]
        if (!equal(previousRecord[entry.name], nextValue)) {
          mask = (mask | (1 << index)) >>> 0
          this.shape.writeFieldTrusted(index, nextValue, this.writer)
        }
      }
    } finally {
      this.shape.clearCaches()
    }

    if (mask === 0) return null

    this.writer.put(0, 1, DeltaCodec.deltaMode)
    this.writer.put(1, this.maskWidth, mask)
    return this.writer.copy()
  }

  /**
   * Decodes and validates a full state snapshot
   * @param bytes encoded snapshot bytes
   */
  public decodeFull(bytes: Uint8Array): P {
    if (bytes.length < 1) throw new DecoderError('Packet is too short')
    if (bytes[0] !== DeltaCodec.fullMode) {
      throw new DecoderError('Delta mode is invalid')
    }

    const buffer = ByteBuf.wrapInto(bytes, this.buffer)
    buffer.readerIndex = 1
    this.reader.begin(buffer, bytes.length)

    try {
      const packet = this.shape.read(this.reader)
      if (this.reader.remaining !== 0) {
        throw new DecoderError('Packet has bytes left over')
      }

      return packet
    } finally {
      this.reader.reset()
      buffer.clearBacking()
    }
  }

  /**
   * Applies either a full snapshot or a sparse delta patch onto a base state
   * @param base existing state before the update
   * @param patch encoded snapshot or delta bytes
   */
  public apply(base: P, patch: Uint8Array): P {
    if (patch.length < 1) throw new DecoderError('Packet is too short')

    const mode = patch[0]
    if (mode === DeltaCodec.fullMode) return this.decodeFull(patch)
    if (mode !== DeltaCodec.deltaMode) {
      throw new DecoderError('Delta mode is invalid')
    }

    const buffer = ByteBuf.wrapInto(patch, this.buffer)
    buffer.readerIndex = 1
    this.reader.begin(buffer, patch.length)

    try {
      const mask =
        this.maskWidth === 1
          ? this.reader.uint8()
          : this.maskWidth === 2
            ? this.reader.uint16()
            : this.reader.uint32()
      if ((mask & ~this.validMask) !== 0) {
        throw new DecoderError('Delta mask is invalid')
      }

      let packet: P
      if (this.applier !== null) {
        packet = this.applier(base, mask, this.shape, this.reader)
      } else if (this.maker !== null) {
        const baseRecord = base as Readonly<Record<string, unknown>>
        const entries = this.entries
        const count = entries.length
        const values = this.scratch ?? new Array<unknown>(count)

        try {
          for (let index = 0; index < count; index++) {
            const entry = entries[index]
            if (entry === undefined) continue

            values[index] =
              (mask & (1 << index)) !== 0
                ? this.shape.readField(index, this.reader)
                : baseRecord[entry.name]
          }

          if (this.reader.remaining !== 0) {
            throw new DecoderError('Packet has bytes left over')
          }

          packet = new this.maker(...values)
        } finally {
          values.fill(undefined)
        }
      } else {
        const baseRecord = base as Readonly<Record<string, unknown>>
        const entries = this.entries
        const count = entries.length
        const values: Record<string, unknown> = {}
        for (let index = 0; index < count; index++) {
          const entry = entries[index]
          if (entry === undefined) continue

          values[entry.name] =
            (mask & (1 << index)) !== 0
              ? this.shape.readField(index, this.reader)
              : baseRecord[entry.name]
        }

        if (this.reader.remaining !== 0) {
          throw new DecoderError('Packet has bytes left over')
        }

        packet = this.type.from(values)
      }

      const typeConstructor: unknown = this.type
      const trustedBase =
        typeof typeConstructor === 'function' && base instanceof typeConstructor
      const reason = trustedBase
        ? this.type.schema.breach(packet)
        : this.type.schema.refusal(packet)
      if (reason !== null) throw new DecoderError(reason)

      return packet
    } finally {
      this.reader.reset()
      buffer.clearBacking()
    }
  }

  /**
   * Builds a fresh packet instance by overlaying partial field changes onto a base state
   * @param base current packet state
   * @param changes partial field overrides
   */
  public merge(base: P, changes: Partial<P>): P {
    if (this.merger !== null) return this.merger(base, changes)

    const baseRecord = base as Readonly<Record<string, unknown>>
    const patchRecord = changes as Readonly<Record<string, unknown>>
    const entries = this.entries
    const count = entries.length

    if (this.maker !== null) {
      const values = this.scratch ?? new Array<unknown>(count)
      try {
        for (let index = 0; index < count; index++) {
          const entry = entries[index]
          if (entry === undefined) continue

          const name = entry.name
          const next = Object.hasOwn(patchRecord, name)
            ? patchRecord[name]
            : undefined
          values[index] = next !== undefined ? next : baseRecord[name]
        }

        return new this.maker(...values)
      } finally {
        values.fill(undefined)
      }
    }

    const values: Record<string, unknown> = {}
    for (let index = 0; index < count; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const name = entry.name
      const next = Object.hasOwn(patchRecord, name)
        ? patchRecord[name]
        : undefined
      values[name] = next !== undefined ? next : baseRecord[name]
    }

    return this.type.from(values)
  }

  /**
   * Compiles a positional sparse patch applier for a plain packet subclass, or null
   * @param entries schema entries in wire order
   * @param maker positional packet constructor
   */
  private static buildApplier<P>(
    entries: readonly SchemaEntry[],
    maker: PacketMaker<P>,
  ): DeltaApplier<P> | null {
    const steps: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const bit = String(1 << index)
      const key = Compiled.key(entry.name)
      steps.push(
        `const ${valueName} = (mask & (${bit})) !== 0 ? shape.readField(${String(index)}, reader) : base[${key}]`,
      )
      args.push(valueName)
    }

    steps.push(
      "if (reader.remaining !== 0) throw new Failure('Packet has bytes left over')",
      `return new make(${args.join(', ')})`,
    )

    return Compiled.tryBuild<DeltaApplier<P>>(
      ['make', 'Failure'],
      [maker, DecoderError],
      `return function applyDelta(base, mask, shape, reader) {\n${steps.join('\n')}\n}`,
    )
  }

  /**
   * Compiles a positional partial overlay builder for a plain packet subclass, or null
   * @param entries schema entries in wire order
   * @param maker positional packet constructor
   */
  private static buildMerger<P>(
    entries: readonly SchemaEntry[],
    maker: PacketMaker<P>,
  ): DeltaMerger<P> | null {
    const steps: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const patchName = `c${String(index)}`
      const valueName = `v${String(index)}`
      const key = Compiled.key(entry.name)
      steps.push(
        `const ${patchName} = hasOwn(changes, ${key}) ? changes[${key}] : undefined`,
        `const ${valueName} = ${patchName} !== undefined ? ${patchName} : base[${key}]`,
      )
      args.push(valueName)
    }

    steps.push(`return new make(${args.join(', ')})`)

    return Compiled.tryBuild<DeltaMerger<P>>(
      ['make', 'hasOwn'],
      [maker, Object.hasOwn],
      `return function mergeDelta(base, changes) {\n${steps.join('\n')}\n}`,
    )
  }

  /**
   * Compiles an equality comparator tailored to a schema field
   * @param field schema field definition
   * @param seen comparators already built for nested packet classes
   */
  private static comparator(
    field: FieldType<unknown>,
    seen: Map<unknown, FieldEqual>,
  ): FieldEqual {
    if (field instanceof QuantizedField) {
      return (left: unknown, right: unknown): boolean => {
        if (Object.is(left, right)) return true
        if (
          typeof left !== 'number' ||
          typeof right !== 'number' ||
          !Number.isFinite(left) ||
          !Number.isFinite(right)
        ) {
          return false
        }

        return field.pack(left) === field.pack(right)
      }
    }

    if (field instanceof BytesField) {
      return (left: unknown, right: unknown): boolean =>
        DeltaCodec.bytesEqual(left, right)
    }

    if (field instanceof DateField) {
      return (left: unknown, right: unknown): boolean =>
        DeltaCodec.dateEqual(left, right)
    }

    if (FlagsField.is(field)) {
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true

        const leftMask = field.pack(left)
        const rightMask = field.pack(right)
        return leftMask >= 0 && leftMask === rightMask
      }
    }

    if (field instanceof SetField) {
      const itemEqual = DeltaCodec.comparator(field.item, seen)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (
          !(left instanceof Set) ||
          !(right instanceof Set) ||
          left.size !== right.size
        ) {
          return false
        }

        if (itemEqual === Object.is) {
          for (const item of left) {
            if (!right.has(item)) return false
          }

          return true
        }

        const matched = new Uint8Array(right.size)
        for (const item of left) {
          let found = false
          let index = 0
          for (const candidate of right) {
            if (matched[index] === 0 && itemEqual(item, candidate)) {
              matched[index] = 1
              found = true
              break
            }

            index += 1
          }

          if (!found) return false
        }

        return true
      }
    }

    if (field instanceof ListField) {
      const itemEqual = DeltaCodec.comparator(field.item, seen)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (
          !Array.isArray(left) ||
          !Array.isArray(right) ||
          left.length !== right.length
        ) {
          return false
        }

        for (let index = 0; index < left.length; index++) {
          if (!itemEqual(left[index], right[index])) return false
        }

        return true
      }
    }

    if (TupleField.is(field)) {
      const items = field.items.map((item: FieldType<unknown>): FieldEqual =>
        DeltaCodec.comparator(item, seen),
      )
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (
          !Array.isArray(left) ||
          !Array.isArray(right) ||
          left.length !== items.length ||
          right.length !== items.length
        ) {
          return false
        }

        for (let index = 0; index < items.length; index++) {
          const itemEqual = items[index]
          if (
            itemEqual !== undefined &&
            !itemEqual(left[index], right[index])
          ) {
            return false
          }
        }

        return true
      }
    }

    if (field instanceof MapField) {
      const keyEqual = DeltaCodec.comparator(field.key, seen)
      const valueEqual = DeltaCodec.comparator(field.value, seen)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (
          !(left instanceof Map) ||
          !(right instanceof Map) ||
          left.size !== right.size
        ) {
          return false
        }

        if (keyEqual === Object.is) {
          for (const [key, value] of left) {
            if (!right.has(key)) return false
            if (!valueEqual(value, right.get(key))) return false
          }

          return true
        }

        const matched = new Uint8Array(right.size)
        for (const [key, value] of left) {
          let found = false
          let index = 0
          for (const [otherKey, otherValue] of right) {
            if (
              matched[index] === 0 &&
              keyEqual(key, otherKey) &&
              valueEqual(value, otherValue)
            ) {
              matched[index] = 1
              found = true
              break
            }

            index += 1
          }

          if (!found) return false
        }

        return true
      }
    }

    if (field instanceof OptionalField) {
      const innerEqual = DeltaCodec.comparator(field.inner, seen)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (left === null || right === null) return false

        return innerEqual(left, right)
      }
    }

    if (FallbackField.is(field)) {
      return DeltaCodec.comparator(field.inner, seen)
    }

    if (TransformField.is(field)) {
      const innerEqual = DeltaCodec.comparator(field.inner, seen)
      return (left: unknown, right: unknown): boolean => {
        if (Object.is(left, right)) return true

        let leftWire: unknown
        let rightWire: unknown
        try {
          leftWire = field.encode(left)
          rightWire = field.encode(right)
        } catch {
          return false
        }

        return innerEqual(leftWire, rightWire)
      }
    }

    if (field instanceof UnionField) {
      const members = field.members.map(
        (member: FieldType<unknown>): FieldEqual =>
          DeltaCodec.comparator(member, seen),
      )
      return (left: unknown, right: unknown): boolean => {
        if (Object.is(left, right)) return true

        const leftIndex = field.pick(left)
        if (leftIndex < 0 || leftIndex !== field.pick(right)) return false

        const memberEqual = members[leftIndex]
        return memberEqual?.(left, right) === true
      }
    }

    if (field instanceof NestedField) {
      return DeltaCodec.schemaComparator(field.type, seen)
    }

    if (DiscriminatedField.is(field)) {
      const variants = field.entries.map((entry): FieldEqual =>
        DeltaCodec.schemaComparator(entry.type, seen),
      )
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true

        const leftEntry = field.of(left)
        const rightEntry = field.of(right)
        if (leftEntry === null || rightEntry?.index !== leftEntry.index) {
          return false
        }

        const variantEqual = variants[leftEntry.index]
        return variantEqual?.(left, right) === true
      }
    }

    switch (field.kind) {
      case 'int8':
      case 'uint8':
      case 'int16':
      case 'uint16':
      case 'int32':
      case 'uint32':
      case 'float32':
      case 'float64':
      case 'varint':
      case 'varuint':
      case 'int64':
      case 'uint64':
      case 'boolean':
      case 'string':
      case 'choice':
      case 'uuid':
      case 'literal':
        return Object.is
      default:
        return (left: unknown, right: unknown): boolean =>
          DeltaCodec.fallbackEqual(left, right)
    }
  }

  /**
   * Compiles a field-by-field comparator for a nested packet class
   * @param type nested packet class
   * @param seen comparators already built
   */
  private static schemaComparator(
    type: SchemaType<unknown>,
    seen: Map<unknown, FieldEqual>,
  ): FieldEqual {
    const existing = seen.get(type)
    if (existing !== undefined) return existing

    let compiled: FieldEqual = (left: unknown, right: unknown): boolean =>
      Object.is(left, right)
    const wrapper: FieldEqual = (left: unknown, right: unknown): boolean =>
      compiled(left, right)
    seen.set(type, wrapper)

    const entries = type.schema.entries
    const checks = entries.map((entry: SchemaEntry): FieldEqual =>
      DeltaCodec.comparator(entry.field, seen),
    )

    compiled = (left: unknown, right: unknown): boolean => {
      if (left === right) return true
      if (
        typeof left !== 'object' ||
        typeof right !== 'object' ||
        left === null ||
        right === null
      ) {
        return false
      }

      const leftRecord = left as Readonly<Record<string, unknown>>
      const rightRecord = right as Readonly<Record<string, unknown>>
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index]
        const check = checks[index]
        if (entry === undefined || check === undefined) continue
        if (!check(leftRecord[entry.name], rightRecord[entry.name])) {
          return false
        }
      }

      return true
    }

    return wrapper
  }

  /**
   * Compares two byte arrays element by element
   * @param left first byte array
   * @param right second byte array
   */
  private static bytesEqual(left: unknown, right: unknown): boolean {
    if (left === right) return true
    if (
      !(left instanceof Uint8Array) ||
      !(right instanceof Uint8Array) ||
      left.length !== right.length
    ) {
      return false
    }

    for (let index = 0; index < left.length; index++) {
      if (left[index] !== right[index]) return false
    }

    return true
  }

  /**
   * Compares two Date values by epoch millisecond timestamp
   * @param left first date
   * @param right second date
   */
  private static dateEqual(left: unknown, right: unknown): boolean {
    if (left === right) return true
    if (!(left instanceof Date) || !(right instanceof Date)) return false

    return Object.is(left.getTime(), right.getTime())
  }

  /**
   * Deep equality fallback for dynamic containers and custom fields
   * @param left first value
   * @param right second value
   */
  private static fallbackEqual(left: unknown, right: unknown): boolean {
    return DeltaCodec.deepEqual(left, right, 0)
  }

  /**
   * Bounded recursive structural equality check
   * @param left first value
   * @param right second value
   * @param depth current recursion level
   */
  private static deepEqual(
    left: unknown,
    right: unknown,
    depth: number,
  ): boolean {
    if (Object.is(left, right)) return true
    if (
      depth >= DeltaCodec.maxEqualDepth ||
      typeof left !== 'object' ||
      typeof right !== 'object' ||
      left === null ||
      right === null
    ) {
      return false
    }

    if (left instanceof Uint8Array || right instanceof Uint8Array) {
      return DeltaCodec.bytesEqual(left, right)
    }

    if (left instanceof Date || right instanceof Date) {
      return DeltaCodec.dateEqual(left, right)
    }

    if (Array.isArray(left) || Array.isArray(right)) {
      if (
        !Array.isArray(left) ||
        !Array.isArray(right) ||
        left.length !== right.length
      ) {
        return false
      }

      for (let index = 0; index < left.length; index++) {
        if (!DeltaCodec.deepEqual(left[index], right[index], depth + 1)) {
          return false
        }
      }

      return true
    }

    if (left instanceof Set || right instanceof Set) {
      if (
        !(left instanceof Set) ||
        !(right instanceof Set) ||
        left.size !== right.size
      ) {
        return false
      }

      const matched = new Uint8Array(right.size)
      for (const item of left) {
        let found = false
        let index = 0
        for (const candidate of right) {
          if (
            matched[index] === 0 &&
            DeltaCodec.deepEqual(item, candidate, depth + 1)
          ) {
            matched[index] = 1
            found = true
            break
          }

          index += 1
        }

        if (!found) return false
      }

      return true
    }

    if (left instanceof Map || right instanceof Map) {
      if (
        !(left instanceof Map) ||
        !(right instanceof Map) ||
        left.size !== right.size
      ) {
        return false
      }

      for (const [key, value] of left) {
        if (!right.has(key)) return false
        if (!DeltaCodec.deepEqual(value, right.get(key), depth + 1)) {
          return false
        }
      }

      return true
    }

    const leftPrototype: unknown = Object.getPrototypeOf(left)
    const rightPrototype: unknown = Object.getPrototypeOf(right)
    if (
      leftPrototype !== rightPrototype ||
      (leftPrototype !== Object.prototype && leftPrototype !== null)
    ) {
      return false
    }

    const leftRecord = left as Readonly<Record<string, unknown>>
    const rightRecord = right as Readonly<Record<string, unknown>>
    const keys = Object.keys(leftRecord)
    if (keys.length !== Object.keys(rightRecord).length) return false

    for (const key of keys) {
      if (!Object.hasOwn(rightRecord, key)) return false
      if (!DeltaCodec.deepEqual(leftRecord[key], rightRecord[key], depth + 1)) {
        return false
      }
    }

    return true
  }
}

/**
 * Tracks a state object across ticks and emits snapshots or sparse delta patches
 * @class
 */
export class DeltaTracker<P extends object> {
  /**
   * Underlying delta codec for the tracked schema
   */
  private readonly codec: DeltaCodec<P>

  /**
   * Last flushed state baseline
   */
  private baseline: P

  /**
   * Latest local state awaiting flush
   */
  private state: P

  /**
   * @param codec compiled delta codec for the schema
   * @param initial starting state
   */
  private constructor(codec: DeltaCodec<P>, initial: P) {
    this.codec = codec
    this.baseline = initial
    this.state = initial
  }

  /**
   * Creates a delta tracker seeded with an initial state
   * @param type packet class carrying the schema
   * @param initial starting state
   */
  public static of<P extends object>(
    type: SchemaType<P>,
    initial: P,
  ): DeltaTracker<P> {
    return new DeltaTracker<P>(DeltaCodec.of<P>(type), initial)
  }

  /**
   * Current state held by the tracker
   */
  public get current(): P {
    return this.state
  }

  /**
   * Replaces the current state without advancing the flushed baseline
   * @param next updated packet state
   */
  public update(next: P): void {
    this.state = next
  }

  /**
   * Applies partial field updates onto the current state
   * @param changes fields to overwrite
   */
  public patch(changes: Partial<P>): void {
    this.state = this.codec.merge(this.state, changes)
  }

  /**
   * Encodes a full snapshot of the current state
   */
  public snapshot(): Uint8Array {
    return this.codec.encodeFull(this.state)
  }

  /**
   * Encodes a delta patch since the last flush and advances the baseline, or null
   */
  public flush(): Uint8Array | null {
    const diff = this.codec.encodeDiff(this.baseline, this.state)
    if (diff !== null) this.baseline = this.state

    return diff
  }
}
