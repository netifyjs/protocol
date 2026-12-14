import { EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import { CustomField } from '../../../../field/custom/index.ts'
import { DateField } from '../../../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
  type DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { JsonField } from '../../../../field/json/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { NestedField } from '../../../../field/nested/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { TransformField } from '../../../../field/transform/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { UnionField } from '../../../../field/union/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import { BinaryFieldScalars } from '../scalars/index.ts'
import type { BinaryUnit } from '../unit/index.ts'
import type { Write } from '../write/index.ts'
import type { BrowserBinaryWriter } from '../writer/index.ts'

/**
 * Unchecked field encoders for browser binary shapes
 * @class
 */
export class BinaryFieldEncoders {
  /**
   * Shared 16-byte scratch array for UUID writes
   */
  private static readonly uuidBytes: Uint8Array =
    /* @__PURE__ */ new Uint8Array(UuidField.byteLength)

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nesting depth during packet encoding
   */
  private static encodeDepth = 0

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Builds an unchecked field writer
   * @param field field descriptor
   * @param resolve nested shape compiler
   */
  public static plain(
    field: FieldType<unknown>,
    resolve: ShapeResolver,
  ): Write {
    if (field instanceof NumberField) return BinaryFieldScalars.number(field)
    if (field instanceof QuantizedField) {
      return BinaryFieldScalars.quantized(field)
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64'
        ? (value: unknown, writer: BrowserBinaryWriter): void => {
            writer.int64(value as bigint)
          }
        : (value: unknown, writer: BrowserBinaryWriter): void => {
            writer.uint64(value as bigint)
          }
    }

    if (field instanceof BooleanField) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.boolean(value as boolean)
      }
    }

    if (field instanceof TextField) {
      const prefix = field.prefix
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.string(value as string, prefix)
      }
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null || field.prefix === 0) {
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.bytes(value as Uint8Array)
        }
      }

      const prefix = field.prefix
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.blob(value as Uint8Array, prefix)
      }
    }

    if (field instanceof UuidField) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (
          typeof value !== 'string' ||
          !UuidField.writeBytes(value, BinaryFieldEncoders.uuidBytes, 0)
        ) {
          throw new EncoderError('UUID is invalid')
        }

        writer.bytes(BinaryFieldEncoders.uuidBytes)
      }
    }

    if (FlagsField.is(field)) return BinaryFieldScalars.flags(field)
    if (field instanceof DateField) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.int64(BigInt((value as Date).getTime()))
      }
    }

    if (ChoiceField.is(field)) return BinaryFieldScalars.choice(field)
    if (field instanceof ListField) {
      return BinaryFieldEncoders.list(field, resolve)
    }

    if (field instanceof SetField) {
      return BinaryFieldEncoders.set(field, resolve)
    }

    if (field instanceof OptionalField) {
      const inner = BinaryFieldEncoders.plain(field.inner, resolve)
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.boolean(value !== null)
        if (value !== null) inner(value, writer)
      }
    }

    if (field instanceof NestedField) {
      const shape = resolve(field.type)
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (BinaryFieldEncoders.encodeDepth >= BinaryFieldEncoders.deepest) {
          throw new EncoderError('Value is too deep')
        }

        BinaryFieldEncoders.encodeDepth += 1
        try {
          shape.write(value as object, writer)
        } finally {
          BinaryFieldEncoders.encodeDepth -= 1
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
        BinaryFieldEncoders.plain(item, resolve),
      )
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        const values = value as readonly unknown[]
        for (let index = 0; index < items.length; index++) {
          items[index]?.(values[index], writer)
        }
      }
    }

    if (field instanceof MapField) {
      return BinaryFieldEncoders.map(field, resolve)
    }

    if (field instanceof UnionField) {
      return BinaryFieldEncoders.union(field, resolve)
    }

    if (DiscriminatedField.is(field)) {
      return BinaryFieldEncoders.discriminated(field, resolve)
    }

    if (field instanceof JsonField) {
      const prefix = field.prefix
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.string(JSON.stringify(value), prefix)
      }
    }

    if (FallbackField.is(field)) {
      return BinaryFieldEncoders.plain(field.inner, resolve)
    }

    if (TransformField.is(field)) {
      const inner = BinaryFieldEncoders.plain(field.inner, resolve)
      const encode = field.encode
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        inner(encode(value), writer)
      }
    }

    if (field instanceof CustomField && field.options.write !== undefined) {
      return field.options.write as unknown as Write
    }

    throw new Error('Field has no binary form')
  }

  /**
   * Builds a list writer
   * @param field list field descriptor
   * @param resolve nested shape compiler
   */
  private static list(
    field: ListField<unknown>,
    resolve: ShapeResolver,
  ): Write {
    const item = BinaryFieldEncoders.plain(field.item, resolve)
    const prefix = field.prefix

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const items = value as readonly unknown[]

      writer.size(prefix, items.length)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Builds a set writer
   * @param field set field descriptor
   * @param resolve nested shape compiler
   */
  private static set(field: SetField<unknown>, resolve: ShapeResolver): Write {
    const item = BinaryFieldEncoders.plain(field.item, resolve)
    const prefix = field.prefix

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const items = value as ReadonlySet<unknown>

      writer.size(prefix, items.size)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Builds a map writer
   * @param field map field descriptor
   * @param resolve nested shape compiler
   */
  private static map(
    field: MapField<unknown, unknown>,
    resolve: ShapeResolver,
  ): Write {
    const key = BinaryFieldEncoders.plain(field.key, resolve)
    const item = BinaryFieldEncoders.plain(field.value, resolve)
    const prefix = field.prefix

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const entries = value as ReadonlyMap<unknown, unknown>

      writer.size(prefix, entries.size)
      for (const [each, entry] of entries) {
        key(each, writer)
        item(entry, writer)
      }
    }
  }

  /**
   * Builds a union index and member writer
   * @param field union field descriptor
   * @param resolve nested shape compiler
   */
  private static union(
    field: UnionField<unknown>,
    resolve: ShapeResolver,
  ): Write {
    const members = field.members.map((member: FieldType<unknown>): Write =>
      BinaryFieldEncoders.plain(member, resolve),
    )

    return (value: unknown, writer: BrowserBinaryWriter): void => {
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
   * Builds a discriminated variant writer
   * @param field discriminated field descriptor
   * @param resolve nested shape compiler
   */
  private static discriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    resolve: ShapeResolver,
  ): Write {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryUnit<unknown> => resolve(entry.type),
    )

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const entry = field.of(value)
      if (entry === null) throw new EncoderError('Variant is unknown')

      const shape = shapes[entry.index]
      if (shape === undefined) throw new EncoderError('Variant is unknown')
      if (BinaryFieldEncoders.encodeDepth >= BinaryFieldEncoders.deepest) {
        throw new EncoderError('Value is too deep')
      }

      writer.uint8(entry.index)
      BinaryFieldEncoders.encodeDepth += 1
      try {
        shape.write(value as object, writer)
      } finally {
        BinaryFieldEncoders.encodeDepth -= 1
      }
    }
  }
}
