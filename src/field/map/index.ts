import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'
import type { PrefixSize } from '../text/prefix/index.ts'

/**
 * Limits on a map
 */
export type MapOptions = {
  /**
   * Fewest entries allowed
   */
  readonly min?: number

  /**
   * Most entries allowed
   */
  readonly max?: number

  /**
   * Bytes in its count on binary wires, 2 by default
   */
  readonly prefix?: PrefixSize
}

/**
 * Keys and values of one field each, held in a Map
 * @class
 */
export class MapField<K, V> extends FieldType<ReadonlyMap<K, V>> {
  /**
   * Kinds that work as keys on every wire
   */
  private static readonly keys: ReadonlySet<string> = new Set<string>([
    'string',
    'uuid',
    'choice',
    'literal',
    'int8',
    'uint8',
    'int16',
    'uint16',
    'int32',
    'uint32',
    'float32',
    'float64',
    'varint',
    'varuint',
  ])

  /**
   * What every key is
   */
  public readonly key: FieldType<K>

  /**
   * What every value is
   */
  public readonly value: FieldType<V>

  /**
   * Fewest entries allowed
   */
  public readonly min: number

  /**
   * Most entries allowed, or null
   */
  public readonly max: number | null

  /**
   * Bytes in its count on binary wires
   */
  public readonly prefix: PrefixSize

  /**
   * Limits as they were asked for
   */
  private readonly options: MapOptions

  /**
   * @param key what every key is
   * @param value what every value is
   * @param options count limits and prefix
   * @param rules extra rules on top of its own
   */
  public constructor(
    key: FieldType<K>,
    value: FieldType<V>,
    options: MapOptions,
    rules: readonly Rule<never>[] = [],
  ) {
    super('map', rules)

    const reason = MapField.limits(key, options)
    if (reason !== null) throw new Error(reason)

    this.key = key
    this.value = value
    this.min = options.min ?? 0
    this.max = options.max ?? null
    this.prefix = options.prefix ?? 2
    this.options = options
  }

  /**
   * Count limits or ruled entries need checking on the wire
   */
  protected limited(): boolean {
    return (
      this.min > 0 || this.max !== null || this.key.ruled || this.value.ruled
    )
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (!(value instanceof Map)) return 'Map is invalid'
    if (value.size < this.min) return 'Map is too short'
    if (this.max !== null && value.size > this.max) return 'Map is too long'

    for (const [key, item] of value as Map<unknown, unknown>) {
      if (key === '__proto__') return 'Key is invalid'

      const reason = this.key.refusal(key) ?? this.value.refusal(item)
      if (reason !== null) return reason
    }

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): MapField<K, V> {
    return new MapField<K, V>(this.key, this.value, this.options, rules)
  }

  /**
   * Why a key field or limits can't be used, or null
   * @param key what every key is
   * @param options limits asked for
   */
  private static limits(
    key: FieldType<unknown>,
    options: MapOptions,
  ): string | null {
    if (!MapField.keys.has(key.kind)) return 'Key field is invalid'

    const min = options.min ?? 0
    const max = options.max ?? Number.MAX_SAFE_INTEGER
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0) {
      return 'Limit is invalid'
    }

    if (min > max) return 'Limit is out of range'
    if (![1, 2, 4].includes(options.prefix ?? 2)) return 'Prefix is invalid'

    return null
  }
}
