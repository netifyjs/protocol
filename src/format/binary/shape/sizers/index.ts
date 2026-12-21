import { EncoderError, type Endian } from '@netifyjs/netify'

import { BinaryTraits } from '../../../bytes/traits/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import type { BytesField } from '../../../../field/bytes/index.ts'
import type { CustomField } from '../../../../field/custom/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedEntry,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../../field/fallback/index.ts'
import {
  type FamilyTable,
  FieldFamily,
} from '../../../../field/family/index.ts'
import type { JsonField } from '../../../../field/json/index.ts'
import type { ListField } from '../../../../field/list/index.ts'
import type { MapField } from '../../../../field/map/index.ts'
import type { NestedField } from '../../../../field/nested/index.ts'
import type { OptionalField } from '../../../../field/optional/index.ts'
import type { SetField } from '../../../../field/set/index.ts'
import type { TextField } from '../../../../field/text/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { TupleField } from '../../../../field/tuple/index.ts'
import type { UnionField } from '../../../../field/union/index.ts'
import { BinaryCustom } from '../custom/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { Size } from '../size/index.ts'
import type { SizedUnit } from '../unit/index.ts'

/**
 * Computes upper wire byte bounds for binary shape fields
 * @class
 */
export class BinaryFieldSizers {
  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nested depth during bound computation
   */
  private static boundDepth = 0

  /**
   * Fields that always have a most
   */
  private static readonly fixed = (): never => {
    throw new Error('Field has no binary form')
  }

  /**
   * How every family is sized
   */
  private static readonly table: FamilyTable<
    [ShapeResolver, Endian],
    number | Size
  > = {
    number: BinaryFieldSizers.fixed,
    quantized: BinaryFieldSizers.fixed,
    bigint: BinaryFieldSizers.fixed,
    boolean: BinaryFieldSizers.fixed,
    text: (field: TextField): number | Size => {
      const prefix = field.prefix
      return (value: unknown): number =>
        prefix + (typeof value === 'string' ? 3 * value.length : 0)
    },
    bytes: (field: BytesField): number | Size => {
      const prefix = field.prefix
      return (value: unknown): number =>
        prefix + (value instanceof Uint8Array ? value.length : 0)
    },
    uuid: BinaryFieldSizers.fixed,
    flags: BinaryFieldSizers.fixed,
    date: BinaryFieldSizers.fixed,
    choice: BinaryFieldSizers.fixed,
    literal: BinaryFieldSizers.fixed,
    list: (
      field: ListField<unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.list(field, resolve, endian),
    set: (
      field: SetField<unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.set(field, resolve, endian),
    tuple: (
      field: TupleField<readonly unknown[]>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.tuple(field, resolve, endian),
    map: (
      field: MapField<unknown, unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.map(field, resolve, endian),
    union: (
      field: UnionField<unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.union(field, resolve, endian),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      resolve: ShapeResolver,
    ): number | Size => BinaryFieldSizers.discriminated(field, resolve),
    optional: (
      field: OptionalField<unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => {
      const inner = BinaryFieldSizers.compile(field.inner, resolve, endian)
      return typeof inner === 'number'
        ? (value: unknown): number => (value === null ? 1 : 1 + inner)
        : (value: unknown, stash: unknown[]): number =>
            value === null ? 1 : 1 + inner(value, stash)
    },
    nested: (
      field: NestedField<unknown>,
      resolve: ShapeResolver,
    ): number | Size => {
      const shape = resolve(field.type)
      return (value: unknown, stash: unknown[]): number => {
        if (typeof value !== 'object' || value === null) return 0
        if (BinaryFieldSizers.boundDepth >= BinaryFieldSizers.deepest) {
          throw new EncoderError('Value is too deep')
        }

        BinaryFieldSizers.boundDepth += 1
        try {
          return shape.size(value, stash)
        } finally {
          BinaryFieldSizers.boundDepth -= 1
        }
      }
    },
    json: (field: JsonField): number | Size => BinaryFieldSizers.json(field),
    transform: (
      field: TransformField<unknown, unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.transform(field, resolve, endian),
    fallback: (
      field: FallbackField<unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.compile(field.inner, resolve, endian),
    custom: (
      field: CustomField<unknown>,
      resolve: ShapeResolver,
      endian: Endian,
    ): number | Size => BinaryFieldSizers.custom(field, endian),
  }

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Bytes a field takes, or how to bound them from its value
   * @param field field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  public static compile(
    field: FieldType<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
  ): number | Size {
    const most = BinaryTraits.of(field).most
    if (most !== null) return most

    return FieldFamily.run<[ShapeResolver, Endian], number | Size>(
      BinaryFieldSizers.table,
      field,
      resolve,
      endian,
    )
  }

  /**
   * Bounds a list from its count and items
   * @param field list field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  private static list(
    field: ListField<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
  ): Size {
    const item = BinaryFieldSizers.compile(field.item, resolve, endian)
    const prefix = field.prefix

    if (typeof item === 'number') {
      return (value: unknown): number =>
        prefix + (Array.isArray(value) ? value.length * item : 0)
    }

    return (value: unknown, stash: unknown[]): number => {
      if (!Array.isArray(value)) return prefix

      let total = prefix
      for (const each of value as unknown[]) total += item(each, stash)
      return total
    }
  }

  /**
   * Bounds a set from its count and items
   * @param field set field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  private static set(
    field: SetField<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
  ): Size {
    const item = BinaryFieldSizers.compile(field.item, resolve, endian)
    const prefix = field.prefix

    if (typeof item === 'number') {
      return (value: unknown): number =>
        prefix + (value instanceof Set ? value.size * item : 0)
    }

    return (value: unknown, stash: unknown[]): number => {
      if (!(value instanceof Set)) return prefix

      let total = prefix
      for (const each of value as ReadonlySet<unknown>)
        total += item(each, stash)
      return total
    }
  }

  /**
   * Most bytes a tuple can take
   * @param field tuple field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  private static tuple(
    field: TupleField<readonly unknown[]>,
    resolve: ShapeResolver,
    endian: Endian,
  ): number | Size {
    const items = field.items.map((item: FieldType<unknown>): number | Size =>
      BinaryFieldSizers.compile(item, resolve, endian),
    )

    let fixed = 0
    const sizes: [number, Size][] = []
    for (let index = 0; index < items.length; index++) {
      const size = items[index]
      if (typeof size === 'number') fixed += size
      else if (size !== undefined) sizes.push([index, size])
    }

    if (sizes.length === 0) return fixed

    return (value: unknown, stash: unknown[]): number => {
      if (!Array.isArray(value)) return fixed

      let total = fixed
      for (const [index, size] of sizes) total += size(value[index], stash)
      return total
    }
  }

  /**
   * Most bytes a map can take
   * @param field map field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  private static map(
    field: MapField<unknown, unknown>,
    resolve: ShapeResolver,
    endian: Endian,
  ): Size {
    const key = BinaryFieldSizers.compile(field.key, resolve, endian)
    const item = BinaryFieldSizers.compile(field.value, resolve, endian)
    const prefix = field.prefix

    if (typeof key === 'number' && typeof item === 'number') {
      const pair = key + item
      return (value: unknown): number =>
        prefix + (value instanceof Map ? value.size * pair : 0)
    }

    return (value: unknown, stash: unknown[]): number => {
      if (!(value instanceof Map)) return prefix

      let total = prefix
      for (const [each, entry] of value as Map<unknown, unknown>) {
        total += typeof key === 'number' ? key : key(each, stash)
        total += typeof item === 'number' ? item : item(entry, stash)
      }

      return total
    }
  }

  /**
   * Most bytes a union can take, its index included
   * @param field union field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  private static union(
    field: UnionField<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
  ): number | Size {
    const members = field.members.map(
      (member: FieldType<unknown>): number | Size =>
        BinaryFieldSizers.compile(member, resolve, endian),
    )

    if (
      members.every((size: number | Size): boolean => typeof size === 'number')
    ) {
      return 1 + Math.max(...(members as number[]))
    }

    return (value: unknown, stash: unknown[]): number => {
      const index = field.candidate(value)
      const size = members[index]
      if (size === undefined) return Number.POSITIVE_INFINITY

      stash.push(index)
      return 1 + (typeof size === 'number' ? size : size(value, stash))
    }
  }

  /**
   * Most bytes a discriminated field can take, its variant index included
   * @param field discriminated field descriptor
   * @param resolve nested shape compiler
   */
  private static discriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    resolve: ShapeResolver,
  ): Size {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): SizedUnit<unknown> => resolve(entry.type),
    )

    return (value: unknown, stash: unknown[]): number => {
      const entry = field.of(value)
      if (entry === null) return 1

      const shape = shapes[entry.index]
      if (shape === undefined) return 1
      if (BinaryFieldSizers.boundDepth >= BinaryFieldSizers.deepest) {
        throw new EncoderError('Value is too deep')
      }

      BinaryFieldSizers.boundDepth += 1
      try {
        return 1 + shape.size(value as object, stash)
      } finally {
        BinaryFieldSizers.boundDepth -= 1
      }
    }
  }

  /**
   * Most bytes a transformed value can take
   * @param field transform field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    resolve: ShapeResolver,
    endian: Endian,
  ): number | Size {
    const inner = BinaryFieldSizers.compile(field.inner, resolve, endian)
    if (typeof inner === 'number') return inner

    return (value: unknown, stash: unknown[]): number => {
      let wire: unknown
      try {
        wire = field.encode(value)
      } catch {
        return Number.POSITIVE_INFINITY
      }

      stash.push(wire)
      return inner(wire, stash)
    }
  }

  /**
   * Most bytes a JSON value can take
   * @param field JSON field descriptor
   */
  private static json(field: JsonField): Size {
    const prefix = field.prefix

    return (value: unknown, stash: unknown[]): number => {
      if (field.refusal(value) !== null) return Number.POSITIVE_INFINITY

      const text = JSON.stringify(value)
      stash.push(text)
      return prefix + 3 * text.length
    }
  }

  /**
   * Bytes a custom value takes
   * @param field custom field descriptor
   * @param endian byte order of the numbers
   */
  private static custom(field: CustomField<unknown>, endian: Endian): Size {
    const custom = new BinaryCustom(field, endian)

    return (value: unknown, stash: unknown[]): number => {
      let bytes: Uint8Array
      try {
        bytes = custom.write(value)
      } catch {
        return Number.POSITIVE_INFINITY
      }

      stash.push(bytes)
      return bytes.length
    }
  }
}
