import { FallbackField } from '../../field/fallback/index.ts'
import type { Rule } from '../../field/rule/index.ts'
import {
  InvalidPolicy,
  type InvalidOptions,
} from '../../protocol/invalid/index.ts'
import { type SchemaEntry, Schema } from '../../schema/layout/index.ts'
import type { Fields } from '../../schema/fields/index.ts'
import type { SchemaType } from '../../schema/type/index.ts'
import type { PacketAttempt } from '../attempt/index.ts'
import { PacketMaker } from '../maker/index.ts'
import type { Input } from '../../schema/input/index.ts'
import type { Values } from '../../schema/values/index.ts'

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

/**
 * Settings for a whole packet
 */
export type PacketOptions<F extends Fields> = {
  /**
   * Rules across its fields, a test giving the reason or a Standard Schema
   */
  readonly check?: Rule<Values<F>> | readonly Rule<Values<F>>[]

  /**
   * Per-packet override for inbound invalid packet handling
   */
  readonly invalid?: InvalidOptions
}

/**
 * Defines packet classes from their fields
 * @class
 */
export class Packet {
  /**
   * Static builders only
   */
  private constructor() {
    return
  }

  /**
   * Positional constructor for a plain Packet.of subclass, or null
   * @param type packet class
   */
  public static maker<P>(type: SchemaType<P>): unknown {
    return PacketMaker.build<P>(type)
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
    const invalid =
      options.invalid === undefined
        ? null
        : InvalidPolicy.validate(options.invalid)
    const schema = Schema.of(fields, rules as readonly Rule<never>[], invalid)
    const fill = schema.fill
    const defaults = schema.entries.filter((entry: SchemaEntry): boolean =>
      FallbackField.is(entry.field),
    )

    const defined = class Defined {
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

      /**
       * First validation refusal for raw input, or null
       * @param values candidate field values
       */
      public static validate(values: unknown): string | null {
        if (
          typeof values !== 'object' ||
          values === null ||
          Array.isArray(values)
        ) {
          return 'Packet is invalid'
        }

        if (defaults.length === 0) return schema.refusal(values)

        const record = values as Readonly<Record<string, unknown>>
        let needsFill = false
        for (const entry of defaults) {
          if (
            !Object.hasOwn(record, entry.name) ||
            record[entry.name] === undefined
          ) {
            needsFill = true
            break
          }
        }

        if (!needsFill) return schema.refusal(values)

        const candidate: Record<string, unknown> = {}
        fill(candidate, record)
        return schema.refusal(candidate)
      }

      /**
       * Validates raw input and builds one on success
       * @param values candidate field values
       */
      public static tryOf<P>(
        this: new (values: Readonly<Record<string, unknown>>) => P,
        values: unknown,
      ): PacketAttempt<P> {
        if (
          typeof values !== 'object' ||
          values === null ||
          Array.isArray(values)
        ) {
          return Packet.refused('Packet is invalid')
        }

        const packet = new this(values as Readonly<Record<string, unknown>>)
        const reason = schema.refusal(packet)
        if (reason !== null) return Packet.refused(reason)

        return Packet.accepted<P>(packet)
      }
    }
    PacketMaker.register(defined)
    return defined as unknown as PacketClass<F>
  }

  /**
   * Wraps a built packet as a successful attempt
   * @param packet validated packet instance
   */
  private static accepted<P>(packet: P): PacketAttempt<P> {
    return {
      /**
       * Validation passed
       */
      ok: true,
      /**
       * Built packet instance
       */
      packet,
    }
  }

  /**
   * Wraps a validation failure as a refused attempt
   * @param reason first validation refusal
   */
  private static refused(reason: string): PacketAttempt<never> {
    return {
      /**
       * Validation failed
       */
      ok: false,
      /**
       * First validation refusal
       */
      reason,
    }
  }
}
