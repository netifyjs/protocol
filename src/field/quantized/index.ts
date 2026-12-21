import { Quantizer, type QuantizerOptions } from '@netifyjs/netify/quantizer'

import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'

/**
 * Range and bit precision for a quantised number field
 */
export type QuantizedOptions = QuantizerOptions

/**
 * A float packed into an unsigned integer over a fixed range
 * @class
 */
export class QuantizedField extends FieldType<number> {
  /**
   * Field kind identifier
   */
  declare public readonly kind: 'quantized'

  /**
   * Bottom of the range
   */
  public readonly min: number

  /**
   * Top of the range
   */
  public readonly max: number

  /**
   * Bit precision between 1 and 32
   */
  public readonly bits: number

  /**
   * Fixed byte width on binary wires
   */
  public readonly width: 1 | 2 | 4

  /**
   * Highest integer step for the bit width
   */
  public readonly steps: number

  /**
   * Distance between adjacent quantised steps
   */
  public readonly precision: number

  /**
   * Quantiser performing range checks and step conversion
   */
  private readonly quantizer: Quantizer

  /**
   * Range and precision options kept for rebuilding
   */
  private readonly options: QuantizedOptions

  /**
   * @param options range and bit width
   * @param rules extra rules on top of its own
   */
  public constructor(
    options: QuantizedOptions,
    rules: readonly Rule<never>[] = [],
  ) {
    super('quantized', rules)

    const quantizer = new Quantizer(options)
    if (!(quantizer.precision > 0)) throw new RangeError('Range is too small')

    this.quantizer = quantizer
    this.min = options.min
    this.max = options.max
    this.bits = options.bits
    this.width = options.bits <= 8 ? 1 : options.bits <= 16 ? 2 : 4
    this.steps = 2 ** options.bits - 1
    this.precision = quantizer.precision
    this.options = options
  }

  /**
   * Clamps and packs a finite float into its unsigned step index
   * @param value float to encode
   */
  public pack(value: number): number {
    return this.quantizer.encode(value)
  }

  /**
   * Expands a packed unsigned step index back into a float
   * @param index packed step index
   */
  public unpack(index: number): number {
    return this.quantizer.decode(index)
  }

  /**
   * Snaps a finite float onto the nearest step within the range
   * @param value float to snap
   */
  public quantize(value: number): number {
    return this.quantizer.decode(this.quantizer.encode(value))
  }

  /**
   * Wire values need range or finiteness validation
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value cannot be quantised, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    if (typeof value !== 'number') return 'Number is invalid'
    if (!Number.isFinite(value)) return 'Number is not finite'

    return null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): QuantizedField {
    return new QuantizedField(this.options, rules)
  }
}
