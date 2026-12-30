import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'
import { ByteCopy } from '../../format/bytes/copy/index.ts'

/**
 * A field with a value to fall back on
 * @class
 */
export class FallbackField<T> extends FieldType<T> {
  /**
   * The field underneath
   */
  public readonly inner: FieldType<T>

  /**
   * Used for anything left out
   */
  public readonly value: T

  /**
   * Whether the value is a primitive anyone can share
   */
  private readonly shared: boolean

  /**
   * @param inner the field underneath
   * @param value what it falls back on
   * @param rules extra rules on top of its own
   */
  public constructor(
    inner: FieldType<T>,
    value: T,
    rules: readonly Rule<never>[] = [],
  ) {
    super('default', rules)

    if (inner.refusal(value) !== null) throw new Error('Default is invalid')

    this.inner = inner
    this.value = value
    this.shared = typeof value !== 'object' || value === null
  }

  /**
   * Whether a field has a default of any kind
   * @param field any field
   */
  public static is(field: FieldType<unknown>): field is FallbackField<unknown> {
    return field instanceof FallbackField
  }

  /**
   * The default for one packet, a copy of its own if it can change
   */
  public fresh(): T {
    return this.shared ? this.value : (FallbackField.copy(this.value) as T)
  }

  /**
   * A deep copy that keeps each object's class
   * @param value anything a field holds
   */
  private static copy(value: unknown): unknown {
    if (typeof value !== 'object' || value === null) return value
    if (value instanceof Uint8Array) return ByteCopy.of(value)
    if (value instanceof Date) return new Date(value.getTime())
    if (Array.isArray(value)) {
      return (value as readonly unknown[]).map((item: unknown): unknown =>
        FallbackField.copy(item),
      )
    }

    if (value instanceof Set) {
      return new Set<unknown>(
        [...(value as ReadonlySet<unknown>)].map((item: unknown): unknown =>
          FallbackField.copy(item),
        ),
      )
    }

    if (value instanceof Map) {
      return new Map<unknown, unknown>(
        [...(value as ReadonlyMap<unknown, unknown>)].map(
          ([key, item]: [unknown, unknown]): [unknown, unknown] => [
            key,
            FallbackField.copy(item),
          ],
        ),
      )
    }

    const prototype = Object.getPrototypeOf(value) as object | null
    const copy = Object.create(prototype) as object
    for (const key of Object.keys(value)) {
      Object.defineProperty(copy, key, {
        /**
         * The copied value
         */
        value: FallbackField.copy((value as Record<string, unknown>)[key]),
        /**
         * Listed like the original
         */
        enumerable: true,
        /**
         * Settable like the original
         */
        writable: true,
        /**
         * Removable like the original
         */
        configurable: true,
      })
    }

    return copy
  }

  /**
   * Follows whatever it holds
   */
  protected limited(): boolean {
    return this.inner.ruled
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return this.inner.refusal(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): FallbackField<T> {
    return new FallbackField<T>(this.inner, this.value, rules)
  }
}

FieldType.registerWrappers({
  /**
   * Wraps a field in FallbackField
   * @param inner underlying field
   * @param value fallback value
   */
  fallback: <T>(inner: FieldType<T>, value: T): FallbackField<T> =>
    new FallbackField<T>(inner, value),
})
