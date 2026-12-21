import { EncoderError, type Endian } from '@netifyjs/netify'

import type { FieldType } from '../../../field/base/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { CustomField } from '../../../field/custom/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
  type DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import { FallbackField } from '../../../field/fallback/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import { ListField } from '../../../field/list/index.ts'
import { MapField } from '../../../field/map/index.ts'
import { NestedField } from '../../../field/nested/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { SetField } from '../../../field/set/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import { TupleField } from '../../../field/tuple/index.ts'
import { UnionField } from '../../../field/union/index.ts'
import { BinaryCustom } from '../custom/index.ts'
import { BinaryFieldInspector } from '../inspect/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { Size } from '../size/index.ts'
import type { BinaryUnit } from '../unit/index.ts'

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
   * @param seen nested packet classes already on the current walk
   */
  public static compile(
    field: FieldType<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown> = new Set<unknown>(),
  ): number | Size {
    const most = BinaryFieldInspector.most(field)
    if (most !== null) return most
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

    if (field instanceof ListField) {
      return BinaryFieldSizers.list(field, resolve, endian, seen)
    }

    if (field instanceof SetField) {
      return BinaryFieldSizers.set(field, resolve, endian, seen)
    }

    if (field instanceof OptionalField) {
      const inner = BinaryFieldSizers.compile(
        field.inner,
        resolve,
        endian,
        seen,
      )
      return typeof inner === 'number'
        ? (value: unknown): number => (value === null ? 1 : 1 + inner)
        : (value: unknown, stash: unknown[]): number =>
            value === null ? 1 : 1 + inner(value, stash)
    }

    if (field instanceof NestedField) {
      const recursive = seen.has(field.type)
      if (!recursive) seen.add(field.type)

      const shape = resolve(field.type)
      if (!recursive) seen.delete(field.type)
      if (!recursive && shape.fixedOnly) return shape.fixed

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
    }

    if (TupleField.is(field)) {
      return BinaryFieldSizers.tuple(field, resolve, endian, seen)
    }

    if (field instanceof MapField) {
      return BinaryFieldSizers.map(field, resolve, endian, seen)
    }

    if (field instanceof UnionField) {
      return BinaryFieldSizers.union(field, resolve, endian, seen)
    }

    if (DiscriminatedField.is(field)) {
      return BinaryFieldSizers.discriminated(field, resolve)
    }

    if (FallbackField.is(field)) {
      return BinaryFieldSizers.compile(field.inner, resolve, endian, seen)
    }

    if (TransformField.is(field)) {
      return BinaryFieldSizers.transform(field, resolve, endian, seen)
    }

    if (field instanceof JsonField) return BinaryFieldSizers.json(field)
    if (field instanceof CustomField) {
      return BinaryFieldSizers.custom(field, endian)
    }

    return (): number => Number.POSITIVE_INFINITY
  }

  /**
   * Bounds a list from its count and items
   * @param field list field descriptor
   * @param resolve nested shape compiler
   * @param endian byte order of the numbers
   * @param seen nested packet classes already on the current walk
   */
  private static list(
    field: ListField<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown>,
  ): Size {
    const item = BinaryFieldSizers.compile(field.item, resolve, endian, seen)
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
   * @param seen nested packet classes already on the current walk
   */
  private static set(
    field: SetField<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown>,
  ): Size {
    const item = BinaryFieldSizers.compile(field.item, resolve, endian, seen)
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
   * @param seen nested packet classes already on the current walk
   */
  private static tuple(
    field: TupleField<readonly unknown[]>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown>,
  ): number | Size {
    const items = field.items.map((item: FieldType<unknown>): number | Size =>
      BinaryFieldSizers.compile(item, resolve, endian, seen),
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
   * @param seen nested packet classes already on the current walk
   */
  private static map(
    field: MapField<unknown, unknown>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown>,
  ): Size {
    const key = BinaryFieldSizers.compile(field.key, resolve, endian, seen)
    const item = BinaryFieldSizers.compile(field.value, resolve, endian, seen)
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
   * @param seen nested packet classes already on the current walk
   */
  private static union(
    field: UnionField<unknown>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown>,
  ): number | Size {
    const members = field.members.map(
      (member: FieldType<unknown>): number | Size =>
        BinaryFieldSizers.compile(member, resolve, endian, seen),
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
      (entry: DiscriminatedEntry): BinaryUnit<unknown> => resolve(entry.type),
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
   * @param seen nested packet classes already on the current walk
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    resolve: ShapeResolver,
    endian: Endian,
    seen: Set<unknown>,
  ): number | Size {
    const inner = BinaryFieldSizers.compile(field.inner, resolve, endian, seen)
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
