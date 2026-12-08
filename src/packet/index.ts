import type { Rule } from '../field/rule/index.ts'
import {
  Schema,
  type Fields,
  type Input,
  type Values,
} from '../schema/index.ts'

/**
 * Settings for a whole packet
 */
export type PacketOptions<F extends Fields> = {
  /**
   * Rules across its fields, a test giving the reason or a Standard Schema
   */
  readonly check?: Rule<Values<F>> | readonly Rule<Values<F>>[]
}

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
}

/**
 * Defines packet classes from their fields
 * @class
 */
export class Packet {
  /**
   * Only static builders
   */
  private constructor() {
    return
  }

  /**
   * A class holding these fields, for a packet class to extend
   * @param fields each field by name, in wire order
   * @param options rules across its fields
   */
  public static of<F extends Fields>(
    fields: F,
    options: PacketOptions<F> = {},
  ): PacketClass<F> {
    const check = options.check ?? []
    const rules = Array.isArray(check) ? check : [check]
    const schema = Schema.of(fields, rules as readonly Rule<never>[])
    const fill = schema.fill

    return class Defined {
      /**
       * Its fields in wire order
       */
      public static readonly schema: Schema = schema

      /**
       * @param values each field's value by name
       */
      public constructor(values: Readonly<Record<string, unknown>>) {
        fill(this, values)
      }

      /**
       * Builds one from each field's value
       * @param values each field's value by name
       */
      public static of<P>(
        this: new (values: Readonly<Record<string, unknown>>) => P,
        values: Readonly<Record<string, unknown>>,
      ): P {
        return new this(values)
      }

      /**
       * Builds one from values that already passed the schema
       * @param values each field's value by name
       */
      public static from<P>(
        this: new (values: Readonly<Record<string, unknown>>) => P,
        values: Readonly<Record<string, unknown>>,
      ): P {
        return new this(values)
      }
    } as unknown as PacketClass<F>
  }
}
