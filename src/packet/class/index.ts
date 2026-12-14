import type { Fields } from '../../schema/fields/index.ts'
import type { Input } from '../../schema/input/index.ts'
import type { Schema } from '../../schema/layout/index.ts'
import type { Values } from '../../schema/values/index.ts'
import type { PacketAttempt } from '../attempt/index.ts'

/**
 * The class Packet.of hands back, for a packet class to extend
 */
export type PacketClass<F extends Fields> = {
  /**
   * Its fields in wire order
   */
  readonly schema: Schema

  /**
   * Builds one from each field's value
   * @param values each field's value by name
   */
  new (values: Input<F>): Values<F>

  /**
   * Builds one from each field's value
   * @param values each field's value by name
   */
  of<P>(this: new (values: Input<F>) => P, values: Input<F>): P

  /**
   * Builds one from values that already passed the schema
   * @param values each field's value by name
   */
  from<P>(
    this: new (values: Input<F>) => P,
    values: Readonly<Record<string, unknown>>,
  ): P

  /**
   * First validation refusal for raw input, or null
   * @param values candidate field values
   */
  validate(values: unknown): string | null

  /**
   * Validates raw input and builds one on success
   * @param values candidate field values
   */
  tryOf<P>(this: new (values: Input<F>) => P, values: unknown): PacketAttempt<P>
}
