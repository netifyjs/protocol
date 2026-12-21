import { EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import type { BigIntField } from '../../../field/bigint/index.ts'
import type { BytesField } from '../../../field/bytes/index.ts'
import type { ChoiceField } from '../../../field/choice/index.ts'
import type { CustomField } from '../../../field/custom/index.ts'
import type {
  DiscriminatedEntry,
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../../field/family/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import type { JsonField } from '../../../field/json/index.ts'
import type { ListField } from '../../../field/list/index.ts'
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
import { UuidField } from '../../../field/uuid/index.ts'
import type { BinaryResolver } from '../resolver/index.ts'
import { BinaryFieldScalars } from '../scalars/index.ts'
import type { BinaryUnit } from '../unit/index.ts'
import type { Write } from '../write/index.ts'
import type { ByteWriter } from '../writer/index.ts'

/**
 * Unchecked field encoders for binary shapes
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
   * Active nested depth during packet encoding
   */
  private static encodeDepth = 0

  /**
   * How every family is written once a value is known to fit
   */
  private static readonly table: FamilyTable<[BinaryResolver], Write> = {
    number: (field: NumberField): Write => BinaryFieldScalars.number(field),
    quantized: (field: QuantizedField): Write =>
      BinaryFieldScalars.quantized(field),
    bigint: (field: BigIntField): Write =>
      field.kind === 'int64'
        ? (value: unknown, writer: ByteWriter): void => {
            writer.int64(value as bigint)
          }
        : (value: unknown, writer: ByteWriter): void => {
            writer.uint64(value as bigint)
          },
    boolean:
      (): Write =>
      (value: unknown, writer: ByteWriter): void => {
        writer.boolean(value as boolean)
      },
    text: (field: TextField): Write => {
      const prefix = field.prefix
      return (value: unknown, writer: ByteWriter): void => {
        writer.string(value as string, prefix)
      }
    },
    bytes: (field: BytesField): Write => {
      if (field.fixed !== null || field.prefix === 0) {
        return (value: unknown, writer: ByteWriter): void => {
          writer.bytes(value as Uint8Array)
        }
      }

      const prefix = field.prefix
      return (value: unknown, writer: ByteWriter): void => {
        writer.blob(value as Uint8Array, prefix)
      }
    },
    uuid:
      (): Write =>
      (value: unknown, writer: ByteWriter): void => {
        if (
          typeof value !== 'string' ||
          !UuidField.writeBytes(value, BinaryFieldEncoders.uuidBytes, 0)
        ) {
          throw new EncoderError('UUID is invalid')
        }

        writer.bytes(BinaryFieldEncoders.uuidBytes)
      },
    flags: (field: FlagsField<string>): Write =>
      BinaryFieldScalars.flags(field),
    date:
      (): Write =>
      (value: unknown, writer: ByteWriter): void => {
        writer.int64(BigInt((value as Date).getTime()))
      },
    choice: (field: ChoiceField<string>): Write =>
      BinaryFieldScalars.choice(field),
    literal: (): Write => (): void => {
      return
    },
    list: (field: ListField<unknown>, resolve: BinaryResolver): Write =>
      BinaryFieldEncoders.list(field, resolve),
    set: (field: SetField<unknown>, resolve: BinaryResolver): Write =>
      BinaryFieldEncoders.set(field, resolve),
    tuple: (
      field: TupleField<readonly unknown[]>,
      resolve: BinaryResolver,
    ): Write => {
      const items = field.items.map((item: FieldType<unknown>): Write =>
        BinaryFieldEncoders.plain(item, resolve),
      )
      return (value: unknown, writer: ByteWriter): void => {
        const values = value as readonly unknown[]
        for (let index = 0; index < items.length; index++) {
          items[index]?.(values[index], writer)
        }
      }
    },
    map: (field: MapField<unknown, unknown>, resolve: BinaryResolver): Write =>
      BinaryFieldEncoders.map(field, resolve),
    union: (field: UnionField<unknown>, resolve: BinaryResolver): Write =>
      BinaryFieldEncoders.union(field, resolve),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      resolve: BinaryResolver,
    ): Write => BinaryFieldEncoders.discriminated(field, resolve),
    optional: (
      field: OptionalField<unknown>,
      resolve: BinaryResolver,
    ): Write => {
      const inner = BinaryFieldEncoders.plain(field.inner, resolve)
      return (value: unknown, writer: ByteWriter): void => {
        writer.boolean(value !== null)
        if (value !== null) inner(value, writer)
      }
    },
    nested: (field: NestedField<unknown>, resolve: BinaryResolver): Write => {
      const shape = resolve(field.type)
      return (value: unknown, writer: ByteWriter): void => {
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
    },
    json: (field: JsonField): Write => {
      const prefix = field.prefix
      return (value: unknown, writer: ByteWriter): void => {
        writer.string(JSON.stringify(value), prefix)
      }
    },
    transform: (
      field: TransformField<unknown, unknown>,
      resolve: BinaryResolver,
    ): Write => {
      const inner = BinaryFieldEncoders.plain(field.inner, resolve)
      const encode = field.encode
      return (value: unknown, writer: ByteWriter): void => {
        inner(encode(value), writer)
      }
    },
    fallback: (field: FallbackField<unknown>, resolve: BinaryResolver): Write =>
      BinaryFieldEncoders.plain(field.inner, resolve),
    custom: (field: CustomField<unknown>): Write => {
      if (field.options.write === undefined) {
        throw new Error('Field has no binary form')
      }

      return field.options.write as unknown as Write
    },
  }

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * How a field is written, once its value is known to fit
   * @param field field descriptor
   * @param resolve nested shape compiler
   */
  public static plain(
    field: FieldType<unknown>,
    resolve: BinaryResolver,
  ): Write {
    return FieldFamily.run<[BinaryResolver], Write>(
      BinaryFieldEncoders.table,
      field,
      resolve,
    )
  }

  /**
   * Writes a count, then each item
   * @param field list field descriptor
   * @param resolve nested shape compiler
   */
  private static list(
    field: ListField<unknown>,
    resolve: BinaryResolver,
  ): Write {
    const item = BinaryFieldEncoders.plain(field.item, resolve)
    const prefix = field.prefix

    return (value: unknown, writer: ByteWriter): void => {
      const items = value as readonly unknown[]

      writer.size(prefix, items.length)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Writes a set's count, then each item
   * @param field set field descriptor
   * @param resolve nested shape compiler
   */
  private static set(field: SetField<unknown>, resolve: BinaryResolver): Write {
    const item = BinaryFieldEncoders.plain(field.item, resolve)
    const prefix = field.prefix

    return (value: unknown, writer: ByteWriter): void => {
      const items = value as ReadonlySet<unknown>

      writer.size(prefix, items.size)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Writes a map's count, then each key and value
   * @param field map field descriptor
   * @param resolve nested shape compiler
   */
  private static map(
    field: MapField<unknown, unknown>,
    resolve: BinaryResolver,
  ): Write {
    const key = BinaryFieldEncoders.plain(field.key, resolve)
    const item = BinaryFieldEncoders.plain(field.value, resolve)
    const prefix = field.prefix

    return (value: unknown, writer: ByteWriter): void => {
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
   * @param field union field descriptor
   * @param resolve nested shape compiler
   */
  private static union(
    field: UnionField<unknown>,
    resolve: BinaryResolver,
  ): Write {
    const members = field.members.map((member: FieldType<unknown>): Write =>
      BinaryFieldEncoders.plain(member, resolve),
    )

    return (value: unknown, writer: ByteWriter): void => {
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
   * Writes a variant's index, then its packet fields
   * @param field discriminated field descriptor
   * @param resolve nested shape compiler
   */
  private static discriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    resolve: BinaryResolver,
  ): Write {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BinaryUnit<unknown> => resolve(entry.type),
    )

    return (value: unknown, writer: ByteWriter): void => {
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
