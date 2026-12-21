import { DecoderError } from '@netifyjs/netify/errors'

import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'
import type { PrefixSize } from '../text/prefix/index.ts'

/**
 * Limits on a free-form JSON field
 */
export type JsonLimits = {
  /**
   * Deepest nesting of lists and objects, 16 by default
   */
  readonly depth?: number

  /**
   * Bytes in its length on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}

/**
 * Anything JSON can hold
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

/**
 * Any JSON value, for data with no fixed shape
 * @class
 */
export class JsonField extends FieldType<JsonValue> {
  /**
   * Deepest nesting allowed
   */
  public readonly depth: number

  /**
   * Bytes in its length on binary wires
   */
  public readonly prefix: PrefixSize

  /**
   * Limits as they were asked for
   */
  private readonly limits: JsonLimits

  /**
   * @param limits nesting and prefix
   * @param rules extra rules on top of its own
   */
  public constructor(limits: JsonLimits, rules: readonly Rule<never>[] = []) {
    super('json', rules)

    const depth = limits.depth ?? 16
    if (!Number.isInteger(depth) || depth < 1 || depth > 256) {
      throw new Error('Depth is invalid')
    }

    if (![1, 2, 4].includes(limits.prefix ?? 2)) {
      throw new Error('Prefix is invalid')
    }

    this.depth = depth
    this.prefix = limits.prefix ?? 2
    this.limits = limits
  }

  /**
   * Key count at which duplicate checking upgrades from a flat list to a set
   */
  private static readonly setThreshold: number = 16

  /**
   * Reused container stack for synchronous JSON scans
   */
  private static readonly scanKinds: number[] = []

  /**
   * Reused key offset stack for synchronous JSON scans
   */
  private static readonly scanOffsets: number[] = []

  /**
   * Reused upgraded key sets for synchronous JSON scans
   */
  private static readonly scanSets: (Set<string> | null)[] = []

  /**
   * Reused flat key list for synchronous JSON scans
   */
  private static readonly scanKeys: string[] = []

  /**
   * Scans JSON text before parsing, enforcing max nesting depth and unique object keys
   * @param text raw JSON text
   * @param maxDepth deepest nesting of arrays and objects allowed
   * @param depthError message thrown past maxDepth
   */
  public static scan(text: string, maxDepth: number, depthError: string): void {
    const kinds = JsonField.scanKinds
    const offsets = JsonField.scanOffsets
    const sets = JsonField.scanSets
    const keys = JsonField.scanKeys
    let expectKey = false
    const length = text.length

    try {
      for (let index = 0; index < length; index++) {
        const code = text.charCodeAt(index)
        if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
          continue
        }

        if (code === 0x22) {
          const start = index
          let escaped = false
          index += 1
          while (index < length) {
            const inner = text.charCodeAt(index)
            if (inner === 0x5c) {
              escaped = true
              index += 2
              continue
            }

            if (inner === 0x22) break
            index += 1
          }

          if (index >= length) return

          if (expectKey) {
            let key: string
            if (escaped) {
              try {
                key = JSON.parse(text.slice(start, index + 1)) as string
              } catch {
                return
              }
            } else {
              key = text.slice(start + 1, index)
            }

            const top = offsets.length - 1
            if (top >= 0) {
              const set = sets[top]
              if (set !== null && set !== undefined) {
                if (set.has(key)) throw new DecoderError('Field is duplicated')
                set.add(key)
              } else {
                const base = offsets[top] ?? 0
                for (let at = base; at < keys.length; at++) {
                  if (keys[at] === key) {
                    throw new DecoderError('Field is duplicated')
                  }
                }

                if (keys.length - base >= JsonField.setThreshold) {
                  const upgraded = new Set<string>()
                  for (let at = base; at < keys.length; at++) {
                    upgraded.add(keys[at] ?? '')
                  }

                  upgraded.add(key)
                  sets[top] = upgraded
                  keys.length = base
                } else {
                  keys.push(key)
                }
              }
            }

            expectKey = false
          }

          continue
        }

        if (code === 0x7b) {
          if (kinds.length >= maxDepth) throw new DecoderError(depthError)
          kinds.push(1)
          offsets.push(keys.length)
          sets.push(null)
          expectKey = true
        } else if (code === 0x7d) {
          if (kinds.pop() === 1) {
            keys.length = offsets.pop() ?? 0
            sets.pop()
          }

          expectKey = false
        } else if (code === 0x5b) {
          if (kinds.length >= maxDepth) throw new DecoderError(depthError)
          kinds.push(0)
          expectKey = false
        } else if (code === 0x5d) {
          if (kinds.pop() === 1) {
            keys.length = offsets.pop() ?? 0
            sets.pop()
          }

          expectKey = false
        } else if (code === 0x2c) {
          expectKey = kinds.length > 0 && kinds[kinds.length - 1] === 1
        } else if (code === 0x3a) {
          expectKey = false
        }
      }
    } finally {
      kinds.length = 0
      offsets.length = 0
      sets.length = 0
      keys.length = 0
    }
  }

  /**
   * Every value gets walked
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return JsonField.walk(value, this.depth)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): JsonField {
    return new JsonField(this.limits, rules)
  }

  /**
   * Why a value isn't plain JSON within the depth, or null
   * @param value anything
   * @param room levels of nesting left
   */
  private static walk(value: unknown, room: number): string | null {
    if (value === null || typeof value === 'string') return null
    if (typeof value === 'boolean') return null
    if (typeof value === 'number') {
      return Number.isFinite(value) ? null : 'Number is not finite'
    }

    if (typeof value !== 'object') return 'Value is not JSON'
    if (room === 0) return 'Value is too deep'

    if (Array.isArray(value)) {
      for (const item of value as unknown[]) {
        const reason = JsonField.walk(item, room - 1)
        if (reason !== null) return reason
      }

      return null
    }

    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      return 'Value is not JSON'
    }

    const record = value as Readonly<Record<string, unknown>>
    for (const key in record) {
      if (!Object.hasOwn(record, key)) continue
      if (key === '__proto__') return 'Key is invalid'

      const reason = JsonField.walk(record[key], room - 1)
      if (reason !== null) return reason
    }

    return null
  }
}
