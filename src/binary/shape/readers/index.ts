import { DecoderError } from '@netifyjs/netify'

import type { FieldType } from '../../../field/base/index.ts'
import { BigIntField } from '../../../field/bigint/index.ts'
import { BooleanField } from '../../../field/boolean/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { ChoiceField } from '../../../field/choice/index.ts'
import { CustomField } from '../../../field/custom/index.ts'
import { DateField } from '../../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
  type DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import { FallbackField } from '../../../field/fallback/index.ts'
import { FlagsField } from '../../../field/flags/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import { ListField } from '../../../field/list/index.ts'
import { LiteralField } from '../../../field/literal/index.ts'
import { MapField } from '../../../field/map/index.ts'
import { NestedField } from '../../../field/nested/index.ts'
import { NumberField } from '../../../field/number/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { QuantizedField } from '../../../field/quantized/index.ts'
import { SetField } from '../../../field/set/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import { TupleField } from '../../../field/tuple/index.ts'
import { UnionField } from '../../../field/union/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import type { PacketReader } from '../../reader/index.ts'
import { BinaryFieldDecoders } from '../decoders/index.ts'
import { BinaryFieldInspector } from '../inspect/index.ts'
import type { Read } from '../read/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { BinaryUnit } from '../unit/index.ts'

/**
 * Compiles validated binary field readers
 * @class
 */
export class BinaryFieldReaders {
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
    resolve: ShapeResolver,
  ): Read {
    const read = BinaryFieldReaders.plain(field, resolve)
    if (BinaryFieldInspector.holder(field)) {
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
   * @param field field descriptor
   * @param resolve nested shape compiler
   */
  private static plain(
    field: FieldType<unknown>,
    resolve: ShapeResolver,
  ): Read {
    if (field instanceof NumberField) return BinaryFieldDecoders.number(field)
    if (field instanceof QuantizedField) {
      return BinaryFieldDecoders.quantized(field)
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64'
        ? (reader: PacketReader): bigint => reader.int64()
        : (reader: PacketReader): bigint => reader.uint64()
    }

    if (field instanceof BooleanField) {
      return (reader: PacketReader): boolean => BinaryFieldDecoders.flag(reader)
    }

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

    if (FlagsField.is(field)) return BinaryFieldDecoders.flags(field)
    if (field instanceof DateField) return BinaryFieldDecoders.date(field)
    if (ChoiceField.is(field)) return BinaryFieldDecoders.choice(field)
    if (field instanceof ListField) {
      return BinaryFieldReaders.list(field, resolve)
    }

    if (field instanceof SetField) {
      return BinaryFieldReaders.set(field, resolve)
    }

    if (field instanceof OptionalField) {
      const inner = BinaryFieldReaders.compile(field.inner, resolve)
      return (reader: PacketReader): unknown =>
        BinaryFieldDecoders.flag(reader) ? inner(reader) : null
    }

    if (field instanceof NestedField) {
      const shape = resolve(field.type)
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
        BinaryFieldReaders.compile(item, resolve),
      )
      return (reader: PacketReader): unknown[] =>
        items.map((item: Read): unknown => item(reader))
    }

    if (field instanceof MapField) {
      return BinaryFieldReaders.map(field, resolve)
    }

    if (field instanceof UnionField) {
      return BinaryFieldReaders.union(field, resolve)
    }

    if (DiscriminatedField.is(field)) {
      return BinaryFieldReaders.discriminated(field, resolve)
    }

    if (field instanceof JsonField) return BinaryFieldDecoders.json(field)
    if (FallbackField.is(field)) {
      return BinaryFieldReaders.compile(field.inner, resolve)
    }

    if (TransformField.is(field)) {
      return BinaryFieldReaders.transform(field, resolve)
    }

    if (field instanceof CustomField && field.options.read !== undefined) {
      return field.options.read
    }

    throw new Error('Field has no binary form')
  }

  /**
   * Reads a count, then that many items, refusing counts the packet can't hold
   * @param field list field descriptor
   * @param resolve nested shape compiler
   */
  private static list(field: ListField<unknown>, resolve: ShapeResolver): Read {
    const item = BinaryFieldReaders.compile(field.item, resolve)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BinaryFieldInspector.least(field.item, new Set<unknown>(), 1)
    if (least === 0) throw new Error('List items take no bytes')

    const trusting =
      BinaryFieldInspector.least(field.item, new Set<unknown>(), 0) === 0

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
   * Reads a count, then that many distinct items
   * @param field set field descriptor
   * @param resolve nested shape compiler
   */
  private static set(field: SetField<unknown>, resolve: ShapeResolver): Read {
    const item = BinaryFieldReaders.compile(field.item, resolve)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BinaryFieldInspector.least(field.item, new Set<unknown>(), 1)
    if (least === 0) throw new Error('Set items take no bytes')

    const trusting =
      BinaryFieldInspector.least(field.item, new Set<unknown>(), 0) === 0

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
   * Reads a map, refusing repeated keys
   * @param field map field descriptor
   * @param resolve nested shape compiler
   */
  private static map(
    field: MapField<unknown, unknown>,
    resolve: ShapeResolver,
  ): Read {
    const key = BinaryFieldReaders.compile(field.key, resolve)
    const item = BinaryFieldReaders.compile(field.value, resolve)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BinaryFieldInspector.pair(field, 1)
    if (least === 0) throw new Error('Map entries take no bytes')

    const trusting = BinaryFieldInspector.pair(field, 0) === 0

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
   * @param field union field descriptor
   * @param resolve nested shape compiler
   */
  private static union(
    field: UnionField<unknown>,
    resolve: ShapeResolver,
  ): Read {
    const members = field.members.map((member: FieldType<unknown>): Read =>
      BinaryFieldReaders.compile(member, resolve),
    )

    return (reader: PacketReader): unknown => {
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
    resolve: ShapeResolver,
  ): Read {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryUnit<unknown> => resolve(entry.type),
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
   * Reads the wire value, then turns it into the packet's
   * @param field transform field descriptor
   * @param resolve nested shape compiler
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    resolve: ShapeResolver,
  ): Read {
    const inner = BinaryFieldReaders.compile(field.inner, resolve)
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
}
