import { Compiled } from '../compiled/index.ts'
import {
  SchemaDescriber,
  type JsonSchemaObject,
  type SchemaDescription,
} from '../describe/index.ts'
import type { FieldType } from '../field/base/index.ts'
import { FallbackField } from '../field/fallback/index.ts'
import { Rules, type Rule } from '../field/rule/index.ts'
import type { InvalidOptions } from '../invalid/index.ts'

/**
 * Copies field values onto a packet being built
 */
type Fill = (target: object, values: Readonly<Record<string, unknown>>) => void

/**
 * A packet's fields by name, in the order they go on the wire
 */
export type Fields = Readonly<Record<string, FieldType<unknown>>>

/**
 * What a packet holds for some fields
 */
export type Values<F extends Fields> = {
  readonly [K in keyof F]: F[K] extends FieldType<infer T> ? T : never
}

/**
 * Names of the fields that fall back on a default
 */
type Defaulted<F extends Fields> = {
  [K in keyof F]: F[K] extends FallbackField<unknown> ? K : never
}[keyof F]

/**
 * What building a packet takes, with defaulted fields left optional
 */
export type Input<F extends Fields> = {
  readonly [
    K in keyof F as K extends Defaulted<F> ? never : K
  ]: F[K] extends FieldType<infer T> ? T : never
} & {
  readonly [K in Defaulted<F>]?: F[K] extends FieldType<infer T> ? T : never
}

/**
 * One named field of a schema
 */
export type SchemaEntry = {
  /**
   * The property it lives under
   */
  readonly name: string

  /**
   * What it holds
   */
  readonly field: FieldType<unknown>
}

/**
 * A packet class that carries its schema
 */
export type SchemaType<P> = {
  /**
   * Shape of its instances
   */
  readonly prototype: P

  /**
   * Its fields in wire order
   */
  readonly schema: Schema

  /**
   * Builds one from values that already passed the schema
   * @param values each field's value by name
   */
  from(values: Readonly<Record<string, unknown>>): NoInfer<P>
}

/**
 * The fields of one packet, in the order they go on the wire
 * @class
 */
export class Schema {
  /**
   * Names a field can't have, since they'd reach into the prototype
   */
  private static readonly reserved: ReadonlySet<string> = new Set<string>([
    '__proto__',
    'constructor',
    'prototype',
  ])

  /**
   * Every field in wire order
   */
  public readonly entries: readonly SchemaEntry[]

  /**
   * Whether any field has rules past what its encoding ensures
   */
  public readonly ruled: boolean

  /**
   * Rules across fields, run once every field fits
   */
  public readonly rules: readonly Rule<never>[]

  /**
   * Copies each field's value onto a packet in wire order, compiled for these fields
   */
  public readonly fill: Fill

  /**
   * Optional per-packet override for inbound invalid packet handling, or null
   */
  public readonly invalid: InvalidOptions | null

  /**
   * @param entries every field in wire order
   * @param rules rules across fields
   * @param invalid optional per-packet invalid handling override
   */
  private constructor(
    entries: readonly SchemaEntry[],
    rules: readonly Rule<never>[],
    invalid: InvalidOptions | null,
  ) {
    this.entries = entries
    this.rules = rules
    this.fill = Schema.filler(entries)
    this.invalid = invalid
    this.ruled =
      rules.length > 0 ||
      entries.some((entry: SchemaEntry): boolean => entry.field.ruled)
  }

  /**
   * A schema for some fields
   * @param fields each field by name, in wire order
   * @param rules rules across fields
   * @param invalid optional per-packet invalid handling override
   */
  public static of(
    fields: Fields,
    rules: readonly Rule<never>[] = [],
    invalid: InvalidOptions | null = null,
  ): Schema {
    const entries = Object.entries(fields).map(
      ([name, field]: [string, FieldType<unknown>]): SchemaEntry => ({
        name,
        field,
      }),
    )

    for (const entry of entries) {
      if (Schema.reserved.has(entry.name)) {
        throw new Error('Field name is reserved')
      }
    }

    return new Schema(entries, rules, invalid)
  }

  /**
   * Why a packet breaks the schema, or null
   * @param packet anything claiming to fit it
   */
  public refusal(packet: unknown): string | null {
    if (typeof packet !== 'object' || packet === null) {
      return 'Packet is invalid'
    }

    for (const entry of this.entries) {
      const reason = entry.field.refusal(Reflect.get(packet, entry.name))
      if (reason !== null) return reason
    }

    return this.breach(packet)
  }

  /**
   * The first rule across fields a packet breaks, or null
   * @param packet a packet whose fields all fit
   */
  public breach(packet: object): string | null {
    return this.rules.length === 0 ? null : Rules.breach(this.rules, packet)
  }

  /**
   * Structured description of every field in this schema
   */
  public describe(): SchemaDescription {
    return SchemaDescriber.describeSchema(this)
  }

  /**
   * Standard JSON Schema representation of this schema
   */
  public toJsonSchema(): JsonSchemaObject {
    return SchemaDescriber.toJsonSchema(this)
  }

  /**
   * A fill made for these fields, defaults copied in for missing values
   * @param entries every field in wire order
   */
  private static filler(entries: readonly SchemaEntry[]): Fill {
    const steps = entries.map((entry: SchemaEntry, index: number): string => {
      const key = Compiled.key(entry.name)
      return FallbackField.is(entry.field)
        ? `t[${key}] = v[${key}] === undefined ? f${String(index)}.fresh() : v[${key}]`
        : `t[${key}] = v[${key}]`
    })

    return Compiled.build<Fill>(
      entries.map(
        (entry: SchemaEntry, index: number): string => `f${String(index)}`,
      ),
      entries.map((entry: SchemaEntry): unknown => entry.field),
      `return function fill(t, v) {\n${steps.join('\n')}\n}`,
    )
  }
}
