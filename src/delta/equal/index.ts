import { EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../field/base/index.ts'
import { DateField } from '../../field/date/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../field/discriminated/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../field/family/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import type { ListField } from '../../field/list/index.ts'
import type { MapField } from '../../field/map/index.ts'
import type { NestedField } from '../../field/nested/index.ts'
import type { OptionalField } from '../../field/optional/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import type { SetField } from '../../field/set/index.ts'
import type { TransformField } from '../../field/transform/index.ts'
import type { TupleField } from '../../field/tuple/index.ts'
import type { UnionField } from '../../field/union/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { WireCache } from '../cache/index.ts'
import type { FieldEqual } from '../comparator/index.ts'
import { DeepEqual } from '../deep/index.ts'

/**
 * Compiles equality comparators tailored to schema fields and nested packets
 * @class
 */
export class FieldEquality {
  /**
   * Deepest nested packet comparison allowed
   */
  private static readonly maxDepth: number = 256

  /**
   * Active nested depth during packet equality checks
   */
  private static depth = 0

  /**
   * Families whose values are the same or aren't
   */
  private static readonly same = (): FieldEqual => Object.is

  /**
   * Families whose values can be anything
   */
  private static readonly deep =
    (): FieldEqual =>
    (left: unknown, right: unknown): boolean =>
      DeepEqual.values(left, right)

  /**
   * How every family is compared
   */
  private static readonly table: FamilyTable<
    [Map<unknown, FieldEqual>, WireCache | null],
    FieldEqual
  > = {
    number: FieldEquality.same,
    quantized:
      (field: QuantizedField): FieldEqual =>
      (left: unknown, right: unknown): boolean => {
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
      },
    bigint: FieldEquality.same,
    boolean: FieldEquality.same,
    text: FieldEquality.same,
    bytes:
      (): FieldEqual =>
      (left: unknown, right: unknown): boolean =>
        DeepEqual.bytes(left, right),
    uuid: FieldEquality.same,
    flags:
      (field: FlagsField<string>): FieldEqual =>
      (left: unknown, right: unknown): boolean => {
        if (left === right) return true

        const leftMask = field.pack(left)
        const rightMask = field.pack(right)
        return leftMask >= 0 && leftMask === rightMask
      },
    date:
      (): FieldEqual =>
      (left: unknown, right: unknown): boolean =>
        DeepEqual.date(left, right),
    choice: FieldEquality.same,
    literal: FieldEquality.same,
    list: (
      field: ListField<unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const itemEqual = FieldEquality.of(field.item, seen)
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
    },
    set: (
      field: SetField<unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const itemEqual = FieldEquality.of(field.item, seen)
      const project = FieldEquality.projector(field.item)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (
          !(left instanceof Set) ||
          !(right instanceof Set) ||
          left.size !== right.size
        ) {
          return false
        }

        if (left.size === 0) return true

        if (itemEqual === Object.is) {
          for (const item of left) {
            if (!right.has(item)) return false
          }

          return true
        }

        if (project !== null) {
          const counts = new Map<number, number>()
          let fallback = false
          for (const item of right) {
            const key = project(item)
            if (key === null) {
              fallback = true
              break
            }

            counts.set(key, (counts.get(key) ?? 0) + 1)
          }

          if (!fallback) {
            for (const item of left) {
              const key = project(item)
              if (key === null) {
                fallback = true
                break
              }

              const remaining = counts.get(key)
              if (remaining === undefined || remaining === 0) return false
              counts.set(key, remaining - 1)
            }

            if (!fallback) return true
          }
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
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const items = field.items.map((item: FieldType<unknown>): FieldEqual =>
        FieldEquality.of(item, seen),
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
    },
    map: (
      field: MapField<unknown, unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const keyEqual = FieldEquality.of(field.key, seen)
      const valueEqual = FieldEquality.of(field.value, seen)
      const project = FieldEquality.projector(field.key)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (
          !(left instanceof Map) ||
          !(right instanceof Map) ||
          left.size !== right.size
        ) {
          return false
        }

        if (left.size === 0) return true

        if (keyEqual === Object.is) {
          for (const [key, value] of left) {
            if (!right.has(key)) return false
            if (!valueEqual(value, right.get(key))) return false
          }

          return true
        }

        if (project !== null) {
          const rightByKey = new Map<number, unknown>()
          let fallback = false
          for (const [otherKey, otherValue] of right) {
            const key = project(otherKey)
            if (key === null || rightByKey.has(key)) {
              fallback = true
              break
            }

            rightByKey.set(key, otherValue)
          }

          if (!fallback) {
            for (const [rawKey, value] of left) {
              const key = project(rawKey)
              if (key === null) {
                fallback = true
                break
              }

              if (!rightByKey.has(key)) return false
              if (!valueEqual(value, rightByKey.get(key))) return false

              rightByKey.delete(key)
            }

            if (!fallback) return true
          }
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
    },
    union: (
      field: UnionField<unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const members = field.members.map(
        (member: FieldType<unknown>): FieldEqual =>
          FieldEquality.of(member, seen),
      )
      return (left: unknown, right: unknown): boolean => {
        if (Object.is(left, right)) return true

        const leftIndex = field.pick(left)
        if (leftIndex < 0 || leftIndex !== field.pick(right)) return false

        const memberEqual = members[leftIndex]
        return memberEqual?.(left, right) === true
      }
    },
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const variants = field.entries.map((entry): FieldEqual =>
        FieldEquality.schema(entry.type, seen),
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
    },
    optional: (
      field: OptionalField<unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => {
      const innerEqual = FieldEquality.of(field.inner, seen)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (left === null || right === null) return false

        return innerEqual(left, right)
      }
    },
    nested: (
      field: NestedField<unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => FieldEquality.schema(field.type, seen),
    json: FieldEquality.deep,
    transform: (
      field: TransformField<unknown, unknown>,
      seen: Map<unknown, FieldEqual>,
      cache: WireCache | null,
    ): FieldEqual => {
      const innerEqual = FieldEquality.of(field.inner, seen)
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

        if (innerEqual(leftWire, rightWire)) return true

        if (cache !== null && field.inner.refusal(rightWire) === null) {
          cache.has = true
          cache.input = right
          cache.wire = rightWire
        }

        return false
      }
    },
    fallback: (
      field: FallbackField<unknown>,
      seen: Map<unknown, FieldEqual>,
    ): FieldEqual => FieldEquality.of(field.inner, seen),
    custom: FieldEquality.deep,
  }

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles an equality comparator tailored to a schema field
   * @param field schema field definition
   * @param seen comparators already built for nested packet classes
   * @param cache optional wire slot shared with a transform writer
   */
  public static of(
    field: FieldType<unknown>,
    seen: Map<unknown, FieldEqual>,
    cache: WireCache | null = null,
  ): FieldEqual {
    return FieldFamily.run<
      [Map<unknown, FieldEqual>, WireCache | null],
      FieldEqual
    >(FieldEquality.table, field, seen, cache)
  }

  /**
   * Projects a quantised, date or flags element to a primitive numeric key, or null
   * @param field collection item or map key field
   */
  private static projector(
    field: FieldType<unknown>,
  ): ((value: unknown) => number | null) | null {
    if (FallbackField.is(field)) {
      return FieldEquality.projector(field.inner)
    }

    if (field instanceof QuantizedField) {
      return (value: unknown): number | null =>
        typeof value === 'number' && Number.isFinite(value)
          ? field.pack(value)
          : null
    }

    if (field instanceof DateField) {
      return (value: unknown): number | null =>
        value instanceof Date ? value.getTime() : null
    }

    if (FlagsField.is(field)) {
      return (value: unknown): number | null => {
        const mask = field.pack(value)
        return mask >= 0 ? mask : null
      }
    }

    return null
  }

  /**
   * Compiles a field-by-field comparator for a nested packet class
   * @param type nested packet class
   * @param seen comparators already built
   */
  private static schema(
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
      FieldEquality.of(entry.field, seen),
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

      if (FieldEquality.depth >= FieldEquality.maxDepth) {
        throw new EncoderError('Packet is too deep')
      }

      FieldEquality.depth += 1
      try {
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
      } finally {
        FieldEquality.depth -= 1
      }
    }

    return wrapper
  }
}
