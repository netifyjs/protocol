import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'
import type { PrefixSize } from '../text/index.ts'

/**
 * Limits on a bytes field
 */
export type BytesOptions = {
  /**
   * Fewest bytes allowed
   */
  readonly min?: number

  /**
   * Most bytes allowed
   */
  readonly max?: number

  /**
   * Bytes in its length on binary wires, 2 by default, or 0 for the rest of the packet
   */
  readonly prefix?: PrefixSize | 0
}

/**
 * Raw bytes
 * @class
 */
export class BytesField extends FieldType<Uint8Array> {
  /**
   * Fewest bytes allowed
   */
  public readonly min: number

  /**
   * Most bytes allowed, or null
   */
  public readonly max: number | null

  /**
   * Bytes in its length on binary wires
   */
  public readonly prefix: PrefixSize | 0

  /**
   * Limits as they were asked for
   */
  private readonly options: BytesOptions

  /**
   * @param options limits on the bytes
   * @param rules extra rules on top of its own
   */
  public constructor(
    options: BytesOptions,
    rules: readonly Rule<never>[] = [],
  ) {
    super('bytes', rules)

    const min = options.min ?? 0
    const max = options.max ?? Number.MAX_SAFE_INTEGER
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0) {
      throw new Error('Limit is invalid')
    }

    if (min > max) throw new Error('Limit is out of range')
    if (![0, 1, 2, 4].includes(options.prefix ?? 2)) {
      throw new Error('Prefix is invalid')
    }

    this.min = min
    this.max = options.max ?? null
    this.prefix = options.prefix ?? 2
    this.options = options
  }

  /**
   * Length limits need checking on the wire
   */
  protected limited(): boolean {
    return this.min > 0 || this.max !== null
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (!(value instanceof Uint8Array)) return 'Bytes are invalid'
    if (value.length < this.min) return 'Bytes are too short'
    if (this.max !== null && value.length > this.max) {
      return 'Bytes are too long'
    }

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): BytesField {
    return new BytesField(this.options, rules)
  }
}
