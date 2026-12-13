import { EncoderError } from '@netifyjs/netify/errors'

import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * How a transformed field turns wire values into packet values and back
 */
export type TransformOptions<W, T> = {
  /**
   * Turns what came off the wire into the packet's value
   * @param wire a value the inner field accepted
   */
  decode(wire: W): T

  /**
   * Turns the packet's value into what goes on the wire
   * @param value what the packet holds
   */
  encode(value: T): W
}

/**
 * A packet value turned into what goes on the wire
 */
export type Wired = {
  /**
   * The value the inner field sends
   */
  readonly wire: unknown
}

/**
 * A field sent as another field's value and held as something else
 * @class
 */
export class TransformField<W, T> extends FieldType<T> {
  /**
   * What goes on the wire
   */
  public readonly inner: FieldType<W>

  /**
   * Turns wire values into packet values
   */
  public readonly decode: (wire: W) => T

  /**
   * Turns packet values into wire values
   */
  public readonly encode: (value: T) => W

  /**
   * @param inner what goes on the wire
   * @param options how values turn into each other
   * @param rules extra rules on top of its own
   */
  public constructor(
    inner: FieldType<W>,
    options: TransformOptions<W, T>,
    rules: readonly Rule<never>[] = [],
  ) {
    super('transform', rules)

    this.inner = inner
    this.decode = (wire: W): T => options.decode(wire)
    this.encode = (value: T): W => options.encode(value)
  }

  /**
   * Whether a field is a transform of anything
   * @param field any field
   */
  public static is(
    field: FieldType<unknown>,
  ): field is TransformField<unknown, unknown> {
    return field instanceof TransformField
  }

  /**
   * The field that actually goes on the wire, past any transforms
   * @param field any field
   */
  public static wire(field: FieldType<unknown>): FieldType<unknown> {
    let found = field
    while (TransformField.is(found)) found = found.inner

    return found
  }

  /**
   * The wire value for a packet value, or why there isn't one
   * @param value what the packet holds
   */
  public wireOf(value: unknown): Wired | string {
    let wire: unknown
    try {
      wire = this.encode(value as T)
    } catch {
      return 'Value is invalid'
    }

    return this.inner.refusal(wire) ?? { wire }
  }

  /**
   * Why a packet value cannot turn into a valid wire value, or null
   * @param value what the packet holds
   */
  public wireFault(value: unknown): string | null {
    let wire: unknown
    try {
      wire = this.encode(value as T)
    } catch {
      return 'Value is invalid'
    }

    return this.inner.refusal(wire)
  }

  /**
   * Encodes and validates a packet value for writing
   * @param value what the packet holds
   */
  public toWire(value: unknown): W {
    let wire: W
    try {
      wire = this.encode(value as T)
    } catch {
      throw new EncoderError('Value is invalid')
    }

    const reason = this.inner.refusal(wire) ?? this.breach(value)
    if (reason !== null) throw new EncoderError(reason)

    return wire
  }

  /**
   * Its checks run on the wire value
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds
   */
  protected fault(value: unknown): string | null {
    return this.wireFault(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): TransformField<W, T> {
    return new TransformField<W, T>(
      this.inner,
      { decode: this.decode, encode: this.encode },
      rules,
    )
  }
}

FieldType.registerWrappers({
  /**
   * Wraps a field in TransformField
   * @param inner underlying wire field
   * @param options decode and encode callbacks
   */
  transform: <W, T>(
    inner: FieldType<W>,
    options: TransformOptions<W, T>,
  ): TransformField<W, T> => new TransformField<W, T>(inner, options),
})
