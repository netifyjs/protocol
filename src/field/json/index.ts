import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'
import type { PrefixSize } from '../text/index.ts'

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

    for (const key of Object.keys(value)) {
      if (key === '__proto__') return 'Key is invalid'

      const reason = JsonField.walk(Reflect.get(value, key), room - 1)
      if (reason !== null) return reason
    }

    return null
  }
}
