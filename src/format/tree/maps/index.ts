import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import type { MapField } from '../../../field/map/index.ts'
import { TreeLeaves } from '../leaves/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeStyle } from '../style/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * Compiles a reader for a map key or value
 */
type BuildRead = (field: FieldType<unknown>, style: TreeStyle) => TreeRead

/**
 * Compiles a writer for a map key or value
 */
type BuildWrite = (field: FieldType<unknown>, style: TreeStyle) => TreeWrite

/**
 * Readers and writers for map fields on object and text wires
 * @class
 */
export class TreeMaps {
  /**
   * Reads a map from an object, or from key and value pairs on text wires
   * @param field what it holds
   * @param style how leaves look
   * @param build compiles a key or value reader
   */
  public static reader(
    field: MapField<unknown, unknown>,
    style: TreeStyle,
    build: BuildRead,
  ): TreeRead {
    const key = build(field.key, { ...style, text: true })
    const item = build(field.value, style)
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER

    if (!style.text) {
      return (raw: unknown): Map<unknown, unknown> => {
        if (!TreeLeaves.plain(raw)) throw new DecoderError('Map is invalid')

        const keys = Object.keys(raw)
        const length = keys.length
        if (length < min) throw new DecoderError('Map is too short')
        if (length > max) throw new DecoderError('Map is too long')

        const entries = new Map<unknown, unknown>()
        for (let index = 0; index < length; index++) {
          const rawKey = keys[index]
          if (rawKey === undefined || rawKey === '__proto__') {
            throw new DecoderError('Key is invalid')
          }

          const each = key(rawKey)
          if (entries.has(each)) throw new DecoderError('Key is repeated')

          entries.set(each, item(raw[rawKey]))
        }

        return entries
      }
    }

    return (raw: unknown): Map<unknown, unknown> => {
      if (!Array.isArray(raw)) throw new DecoderError('Map is invalid')

      const length = raw.length
      if (length < min) throw new DecoderError('Map is too short')
      if (length > max) throw new DecoderError('Map is too long')

      const entries = new Map<unknown, unknown>()
      for (let index = 0; index < length; index++) {
        const pair: unknown = raw[index]
        if (!Array.isArray(pair) || pair.length !== 2) {
          throw new DecoderError('Map is invalid')
        }

        const rawKey: unknown = pair[0]
        if (rawKey === '__proto__') throw new DecoderError('Key is invalid')

        const each = key(rawKey)
        if (entries.has(each)) throw new DecoderError('Key is repeated')

        entries.set(each, item(pair[1]))
      }

      return entries
    }
  }

  /**
   * Validates and writes a map in a single pass
   * @param field what it holds
   * @param style how leaves look
   * @param build compiles a key or value writer
   */
  public static checkedWriter(
    field: MapField<unknown, unknown>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const key = build(field.key, { ...style, text: true })
    const item = build(field.value, style)
    const min = field.min
    const max = field.max
    const hasRules = field.rules.length > 0

    if (style.text) {
      return (value: unknown): unknown[][] => {
        if (!(value instanceof Map)) throw new EncoderError('Map is invalid')

        const size = value.size
        if (size < min) throw new EncoderError('Map is too short')
        if (max !== null && size > max) {
          throw new EncoderError('Map is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const out = new Array<unknown[]>(size)
        let index = 0
        for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
          if (each === '__proto__') throw new EncoderError('Key is invalid')

          out[index] = [key(each), item(entry)]
          index += 1
        }

        return out
      }
    }

    return (value: unknown): Record<string, unknown> => {
      if (!(value instanceof Map)) throw new EncoderError('Map is invalid')

      const size = value.size
      if (size < min) throw new EncoderError('Map is too short')
      if (max !== null && size > max) {
        throw new EncoderError('Map is too long')
      }

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      const target: Record<string, unknown> = {}
      for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
        if (each === '__proto__') throw new EncoderError('Key is invalid')

        target[String(key(each))] = item(entry)
      }

      return target
    }
  }

  /**
   * Writes a map as an object, or as key and value pairs on text wires
   * @param field what it holds
   * @param style how leaves look
   * @param build compiles a key or value writer
   */
  public static writer(
    field: MapField<unknown, unknown>,
    style: TreeStyle,
    build: BuildWrite,
  ): TreeWrite {
    const key = build(field.key, { ...style, text: true })
    const item = build(field.value, style)

    if (style.text) {
      return (value: unknown): unknown[][] => {
        const map = value as ReadonlyMap<unknown, unknown>
        const out = new Array<unknown[]>(map.size)
        let index = 0
        for (const [each, entry] of map) {
          out[index] = [key(each), item(entry)]
          index += 1
        }

        return out
      }
    }

    return (value: unknown): Record<string, unknown> => {
      const target: Record<string, unknown> = {}
      for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
        target[String(key(each))] = item(entry)
      }

      return target
    }
  }
}
