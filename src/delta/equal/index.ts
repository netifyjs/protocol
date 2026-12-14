import { EncoderError } from '@netifyjs/netify'

import type { WireCache } from '../../binary/shape/cache/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { DateField } from '../../field/date/index.ts'
import { DiscriminatedField } from '../../field/discriminated/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { ListField } from '../../field/list/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { SetField } from '../../field/set/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UnionField } from '../../field/union/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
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
        DeepEqual.bytes(left, right)
    }

    if (field instanceof DateField) {
      return (left: unknown, right: unknown): boolean =>
        DeepEqual.date(left, right)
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
    }

    if (field instanceof ListField) {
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
    }

    if (TupleField.is(field)) {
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
    }

    if (field instanceof MapField) {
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
    }

    if (field instanceof OptionalField) {
      const innerEqual = FieldEquality.of(field.inner, seen)
      return (left: unknown, right: unknown): boolean => {
        if (left === right) return true
        if (left === null || right === null) return false

        return innerEqual(left, right)
      }
    }

    if (FallbackField.is(field)) {
      return FieldEquality.of(field.inner, seen)
    }

    if (TransformField.is(field)) {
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
    }

    if (field instanceof UnionField) {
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
    }

    if (field instanceof NestedField) {
      return FieldEquality.schema(field.type, seen)
    }

    if (DiscriminatedField.is(field)) {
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
          DeepEqual.values(left, right)
    }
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
