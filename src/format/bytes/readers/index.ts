import { DecoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import type { BigIntField } from '../../../field/bigint/index.ts'
import type { BytesField } from '../../../field/bytes/index.ts'
import type { ChoiceField } from '../../../field/choice/index.ts'
import type { CustomField } from '../../../field/custom/index.ts'
import type { DateField } from '../../../field/date/index.ts'
import type {
  DiscriminatedEntry,
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../field/fallback/index.ts'
import {
  type FamilyMembers,
  type FamilyTable,
  FieldFamily,
} from '../../../field/family/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import type { JsonField } from '../../../field/json/index.ts'
import type { ListField } from '../../../field/list/index.ts'
import type {
  LiteralField,
  LiteralValue,
} from '../../../field/literal/index.ts'
import type { MapField } from '../../../field/map/index.ts'
import type { NestedField } from '../../../field/nested/index.ts'
import type { NumberField } from '../../../field/number/index.ts'
import type { OptionalField } from '../../../field/optional/index.ts'
import type { QuantizedField } from '../../../field/quantized/index.ts'
import type { SetField } from '../../../field/set/index.ts'
import type { TextField } from '../../../field/text/index.ts'
import type { TransformField } from '../../../field/transform/index.ts'
import type { TupleField } from '../../../field/tuple/index.ts'
import type { UnionField } from '../../../field/union/index.ts'
import { BinaryFieldDecoders } from '../decoders/index.ts'
import type { Read } from '../read/index.ts'
import type { ByteReader } from '../reader/index.ts'
import type { BinaryResolver } from '../resolver/index.ts'
import { BinaryTraits } from '../traits/index.ts'
import type { BinaryUnit } from '../unit/index.ts'

/**
 * Compiles validated binary field readers
 * @class
 */
export class BinaryFieldReaders {
  /**
   * Families whose values are checked as they're read
   */
  private static readonly settled: Readonly<
    Record<keyof FamilyMembers, boolean>
  > = {
    number: false,
    quantized: false,
    bigint: false,
    boolean: false,
    text: false,
    bytes: false,
    uuid: false,
    flags: true,
    date: true,
    choice: false,
    literal: false,
    list: true,
    set: true,
    tuple: true,
    map: true,
    union: true,
    discriminated: true,
    optional: true,
    nested: true,
    json: false,
    transform: true,
    fallback: true,
    custom: false,
  }

  /**
   * How every family is read before its rules are checked
   */
  private static readonly table: FamilyTable<[BinaryResolver], Read> = {
    number: (field: NumberField): Read => BinaryFieldDecoders.number(field),
    quantized: (field: QuantizedField): Read =>
      BinaryFieldDecoders.quantized(field),
    bigint: (field: BigIntField): Read =>
      field.kind === 'int64'
        ? (reader: ByteReader): bigint => reader.int64()
        : (reader: ByteReader): bigint => reader.uint64(),
    boolean:
      (): Read =>
      (reader: ByteReader): boolean =>
        BinaryFieldDecoders.flag(reader),
    text: (field: TextField): Read => {
      const prefix = field.prefix
      return (reader: ByteReader): string => reader.string(prefix)
    },
    bytes: (field: BytesField): Read => {
      if (field.fixed !== null) {
        const size = field.fixed
        return (reader: ByteReader): Uint8Array => reader.bytes(size)
      }

      const prefix = field.prefix
      if (prefix === 0) {
        return (reader: ByteReader): Uint8Array => reader.rest()
      }

      return (reader: ByteReader): Uint8Array => reader.blob(prefix)
    },
    uuid:
      (): Read =>
      (reader: ByteReader): string =>
        reader.uuid(),
    flags: (field: FlagsField<string>): Read =>
      BinaryFieldDecoders.flags(field),
    date: (field: DateField): Read => BinaryFieldDecoders.date(field),
    choice: (field: ChoiceField<string>): Read =>
      BinaryFieldDecoders.choice(field),
    literal: (field: LiteralField<LiteralValue>): Read => {
      const value: unknown = field.value
      return (): unknown => value
    },
    list: (field: ListField<unknown>, resolve: BinaryResolver): Read =>
      BinaryFieldReaders.list(field, resolve),
    set: (field: SetField<unknown>, resolve: BinaryResolver): Read =>
      BinaryFieldReaders.set(field, resolve),
    tuple: (
      field: TupleField<readonly unknown[]>,
      resolve: BinaryResolver,
    ): Read => {
      const items = field.items.map((item: FieldType<unknown>): Read =>
        BinaryFieldReaders.compile(item, resolve),
      )
      return (reader: ByteReader): unknown[] =>
        items.map((item: Read): unknown => item(reader))
    },
    map: (field: MapField<unknown, unknown>, resolve: BinaryResolver): Read =>
      BinaryFieldReaders.map(field, resolve),
    union: (field: UnionField<unknown>, resolve: BinaryResolver): Read =>
      BinaryFieldReaders.union(field, resolve),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      resolve: BinaryResolver,
    ): Read => BinaryFieldReaders.discriminated(field, resolve),
    optional: (
      field: OptionalField<unknown>,
      resolve: BinaryResolver,
    ): Read => {
      const inner = BinaryFieldReaders.compile(field.inner, resolve)
      return (reader: ByteReader): unknown =>
        BinaryFieldDecoders.flag(reader) ? inner(reader) : null
    },
    nested: (field: NestedField<unknown>, resolve: BinaryResolver): Read => {
      const shape = resolve(field.type)
      return (reader: ByteReader): unknown => {
        reader.enter()
        try {
          return shape.read(reader)
        } finally {
          reader.leave()
        }
      }
    },
    json: (field: JsonField): Read => BinaryFieldDecoders.json(field),
    transform: (
      field: TransformField<unknown, unknown>,
      resolve: BinaryResolver,
    ): Read => BinaryFieldReaders.transform(field, resolve),
    fallback: (field: FallbackField<unknown>, resolve: BinaryResolver): Read =>
      BinaryFieldReaders.compile(field.inner, resolve),
    custom: (field: CustomField<unknown>): Read => {
      if (field.options.read === undefined) {
        throw new Error('Field has no binary form')
      }

      return field.options.read as unknown as Read
    },
  }

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * How a field is read, checked as it comes off the wire
   * @param field field descriptor
   * @param resolve nested shape compiler
   */
  public static compile(
    field: FieldType<unknown>,
    resolve: BinaryResolver,
  ): Read {
    const read = BinaryFieldReaders.plain(field, resolve)
    if (BinaryFieldReaders.settled[FieldFamily.of(field)]) {
      if (field.rules.length === 0) return read

      return (reader: ByteReader): unknown => {
        const value = read(reader)
        const reason = field.breach(value)
        if (reason !== null) throw new DecoderError(reason)

        return value
      }
    }

    if (!field.ruled) return read

    return (reader: ByteReader): unknown => {
      const value = read(reader)
      const reason = field.refusal(value)
      if (reason !== null) throw new DecoderError(reason)

      return value
    }
  }

  /**
   * How a field is read, before its rules are checked
   * @param field field descriptor
   * @param resolve nested shape compiler
   */
  private static plain(
    field: FieldType<unknown>,
    resolve: BinaryResolver,
  ): Read {
    return FieldFamily.run<[BinaryResolver], Read>(
      BinaryFieldReaders.table,
      field,
      resolve,
    )
  }

  /**
   * Reads a count, then that many items, refusing counts the packet can't hold
   * @param field list field descriptor
   * @param resolve nested shape compiler
   */
  private static list(
    field: ListField<unknown>,
    resolve: BinaryResolver,
  ): Read {
    const item = BinaryFieldReaders.compile(field.item, resolve)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const { least, counted } = BinaryTraits.of(field.item)
    if (counted === 0) throw new Error('List items take no bytes')

    const trusting = least === 0

    return (reader: ByteReader): unknown[] => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('List is too short')
      if (count > max || count * counted > reader.remaining) {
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
   * Reads a count, then that many distinct items
   * @param field set field descriptor
   * @param resolve nested shape compiler
   */
  private static set(field: SetField<unknown>, resolve: BinaryResolver): Read {
    const item = BinaryFieldReaders.compile(field.item, resolve)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const { least, counted } = BinaryTraits.of(field.item)
    if (counted === 0) throw new Error('Set items take no bytes')

    const trusting = least === 0

    return (reader: ByteReader): Set<unknown> => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('Set is too short')
      if (count > max || count * counted > reader.remaining) {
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
   * Reads a map, refusing repeated keys
   * @param field map field descriptor
   * @param resolve nested shape compiler
   */
  private static map(
    field: MapField<unknown, unknown>,
    resolve: BinaryResolver,
  ): Read {
    const key = BinaryFieldReaders.compile(field.key, resolve)
    const item = BinaryFieldReaders.compile(field.value, resolve)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const { least, counted } = BinaryTraits.together([field.key, field.value])
    if (counted === 0) throw new Error('Map entries take no bytes')

    const trusting = least === 0

    return (reader: ByteReader): Map<unknown, unknown> => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('Map is too short')
      if (count > max || count * counted > reader.remaining) {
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
   * @param field union field descriptor
   * @param resolve nested shape compiler
   */
  private static union(
    field: UnionField<unknown>,
    resolve: BinaryResolver,
  ): Read {
    const members = field.members.map((member: FieldType<unknown>): Read =>
      BinaryFieldReaders.compile(member, resolve),
    )

    return (reader: ByteReader): unknown => {
      const member = members[reader.uint8()]
      if (member === undefined) throw new DecoderError('Union is invalid')

      return member(reader)
    }
  }

  /**
   * Reads a variant index, then that variant packet
   * @param field discriminated field descriptor
   * @param resolve nested shape compiler
   */
  private static discriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    resolve: BinaryResolver,
  ): Read {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryUnit<unknown> => resolve(entry.type),
    )

    return (reader: ByteReader): unknown => {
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
   * Reads the wire value, then turns it into the packet's
   * @param field transform field descriptor
   * @param resolve nested shape compiler
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    resolve: BinaryResolver,
  ): Read {
    const inner = BinaryFieldReaders.compile(field.inner, resolve)
    const decode = field.decode

    return (reader: ByteReader): unknown => {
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
}
