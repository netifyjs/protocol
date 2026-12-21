import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'
import type { PacketReader } from '../../format/binary/reader/index.ts'
import type { PacketWriter } from '../../format/binary/writer/index.ts'

/**
 * How a custom field is read, written and checked
 */
export type CustomOptions<T> = {
  /**
   * Why a value isn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  readonly refusal: (value: unknown) => string | null

  /**
   * Reads it off a binary wire
   * @param reader positioned at the field
   */
  readonly read?: (reader: PacketReader) => T

  /**
   * Puts it on a binary wire
   * @param value what to write
   * @param writer where it goes
   */
  readonly write?: (value: T, writer: PacketWriter) => void

  /**
   * Turns what a text wire carried into the value
   * @param raw a string, number, list or plain object
   */
  readonly parse?: (raw: unknown) => T

  /**
   * Turns the value into something a text wire can carry
   * @param value what to send
   */
  readonly serialize?: (value: T) => unknown
}

/**
 * A field you read and write yourself
 * @class
 */
export class CustomField<T> extends FieldType<T> {
  /**
   * How it's read, written and checked
   */
  public readonly options: CustomOptions<T>

  /**
   * @param options how it's read, written and checked
   * @param rules extra rules on top of its own
   */
  public constructor(
    options: CustomOptions<T>,
    rules: readonly Rule<never>[] = [],
  ) {
    super('custom', rules)

    this.options = options
  }

  /**
   * Your checks always run
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return this.options.refusal(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): CustomField<T> {
    return new CustomField<T>(this.options, rules)
  }
}
