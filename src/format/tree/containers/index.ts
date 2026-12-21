import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import type { ListField } from '../../../field/list/index.ts'
import type { SetField } from '../../../field/set/index.ts'
import type { TupleField } from '../../../field/tuple/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeStyle } from '../style/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * Compiles a reader for a nested container element
 */
type BuildRead = (field: FieldType<unknown>, style: TreeStyle) => TreeRead

/**
 * Compiles a writer for a nested container element
 */
type BuildWrite = (field: FieldType<unknown>, style: TreeStyle) => TreeWrite

/**
 * Readers and writers for list, set and tuple fields
 * @class
 */
export class TreeContainers {
  /**
   * Reads a list, refusing a bad count before any item
   * @param field the list
   * @param style how leaves look
   * @param build compiles an element reader
   */
  public static listReader(
    field: ListField<unknown>,
    style: TreeStyle,
    build: BuildRead,
  ): TreeRead {
    const item = build(field.item, style)
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER

    return (raw: unknown): unknown[] => {
      if (!Array.isArray(raw)) throw new DecoderError('List is invalid')

      const length = raw.length
      if (length < min) throw new DecoderError('List is too short')
      if (length > max) throw new DecoderError('List is too long')

      const out = new Array<unknown>(length)
      for (let index = 0; index < length; index++) {
        out[index] = item(raw[index])
      }

      return out
    }
  }

  /**
   * Validates and writes a list in a single pass
   * @param field the list
   * @param style how leaves look
   * @param build compiles an element writer
   */
  public static listWriter(
    field: ListField<unknown>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const item = build(field.item, style)
    const min = field.min
    const max = field.max
    const hasRules = field.rules.length > 0

    return (value: unknown): unknown[] => {
      if (!Array.isArray(value)) throw new EncoderError('List is invalid')

      const length = value.length
      if (length < min) throw new EncoderError('List is too short')
      if (max !== null && length > max) {
        throw new EncoderError('List is too long')
      }

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      const out = new Array<unknown>(length)
      for (let index = 0; index < length; index++) {
        out[index] = item(value[index])
      }

      return out
    }
  }

  /**
   * Writes a pre-validated list
   * @param field the list
   * @param style how leaves look
   * @param build compiles an element writer
   */
  public static plainListWriter(
    field: ListField<unknown>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const item = build(field.item, style)

    return (value: unknown): unknown[] =>
      (value as readonly unknown[]).map(item)
  }

  /**
   * Reads a set, refusing a bad count or repeated items
   * @param field the set
   * @param style how leaves look
   * @param build compiles an element reader
   */
  public static setReader(
    field: SetField<unknown>,
    style: TreeStyle,
    build: BuildRead,
  ): TreeRead {
    const item = build(field.item, style)
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER

    return (raw: unknown): Set<unknown> => {
      if (!Array.isArray(raw)) throw new DecoderError('Set is invalid')

      const length = raw.length
      if (length < min) throw new DecoderError('Set is too short')
      if (length > max) throw new DecoderError('Set is too long')

      const out = new Set<unknown>()
      for (let index = 0; index < length; index++) {
        const each = item(raw[index])
        if (out.has(each)) throw new DecoderError('Item is repeated')

        out.add(each)
      }

      return out
    }
  }

  /**
   * Validates and writes a set in a single pass
   * @param field the set
   * @param style how leaves look
   * @param build compiles an element writer
   */
  public static setWriter(
    field: SetField<unknown>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const item = build(field.item, style)
    const min = field.min
    const max = field.max
    const hasRules = field.rules.length > 0

    return (value: unknown): unknown[] => {
      if (!(value instanceof Set)) throw new EncoderError('Set is invalid')

      const size = value.size
      if (size < min) throw new EncoderError('Set is too short')
      if (max !== null && size > max) {
        throw new EncoderError('Set is too long')
      }

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      const out = new Array<unknown>(size)
      let index = 0
      for (const each of value as ReadonlySet<unknown>) {
        out[index] = item(each)
        index += 1
      }

      return out
    }
  }

  /**
   * Writes a pre-validated set
   * @param field the set
   * @param style how leaves look
   * @param build compiles an element writer
   */
  public static plainSetWriter(
    field: SetField<unknown>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const item = build(field.item, style)

    return (value: unknown): unknown[] => {
      const set = value as ReadonlySet<unknown>
      const out = new Array<unknown>(set.size)
      let index = 0
      for (const each of set) {
        out[index] = item(each)
        index += 1
      }

      return out
    }
  }

  /**
   * Reads a tuple of exactly its length
   * @param field what it holds
   * @param style how leaves look
   * @param build compiles an element reader
   */
  public static tupleReader(
    field: TupleField<readonly unknown[]>,
    style: TreeStyle,
    build: BuildRead,
  ): TreeRead {
    const items = field.items.map((item: FieldType<unknown>): TreeRead =>
      build(item, style),
    )

    return (raw: unknown): unknown[] => {
      if (!Array.isArray(raw) || raw.length !== items.length) {
        throw new DecoderError('Tuple is invalid')
      }

      return items.map((item: TreeRead, index: number): unknown =>
        item((raw as unknown[])[index]),
      )
    }
  }

  /**
   * Validates and writes a tuple in a single pass
   * @param field what it holds
   * @param style how leaves look
   * @param build compiles an element writer
   */
  public static tupleWriter(
    field: TupleField<readonly unknown[]>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const items = field.items.map((each: FieldType<unknown>): TreeWrite =>
      build(each, style),
    )
    const expected = items.length
    const hasRules = field.rules.length > 0

    return (value: unknown): unknown[] => {
      if (!Array.isArray(value) || value.length !== expected) {
        throw new EncoderError('Tuple is invalid')
      }

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      const out = new Array<unknown>(expected)
      for (let index = 0; index < expected; index++) {
        out[index] = items[index]?.(value[index])
      }

      return out
    }
  }

  /**
   * Writes a pre-validated tuple
   * @param field what it holds
   * @param style how leaves look
   * @param build compiles an element writer
   */
  public static plainTupleWriter(
    field: TupleField<readonly unknown[]>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const items = field.items.map((item: FieldType<unknown>): TreeWrite =>
      build(item, style),
    )

    return (value: unknown): unknown[] =>
      (value as readonly unknown[]).map(
        (each: unknown, index: number): unknown => items[index]?.(each),
      )
  }
}
