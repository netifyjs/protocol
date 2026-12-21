import type {
  JsonSchemaObject,
  SchemaDescription,
} from '../../describe/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { Rules, type Rule } from '../../field/rule/index.ts'
import type { InvalidOptions } from '../../protocol/invalid/index.ts'
import type { SchemaCheck } from '../check/index.ts'
import { SchemaCompiler } from '../compiler/index.ts'
import type { Fields } from '../fields/index.ts'
import type { SchemaFill } from '../fill/index.ts'

/**
 * Introspection hooks registered by the describe module
 */
export type SchemaDescriberHooks = {
  /**
   * Produces a structured description of a schema
   * @param schema schema to inspect
   */
  describeSchema(schema: Schema): SchemaDescription

  /**
   * Produces a JSON Schema object for a schema
   * @param schema schema to convert
   */
  toJsonSchema(schema: Schema): JsonSchemaObject
}

/**
 * One named field of a schema
 */
export type SchemaEntry = {
  /**
   * Property it lives under
   */
  readonly name: string

  /**
   * Field definition
   */
  readonly field: FieldType<unknown>
}

/**
 * The fields of one packet, in wire order
 * @class
 */
export class Schema {
  /**
   * Registered introspection hooks, or null
   */
  private static describer: SchemaDescriberHooks | null = null

  /**
   * Field names that collide with prototype properties
   */
  private static readonly reserved: ReadonlySet<string> = new Set<string>([
    '__proto__',
    'constructor',
    'prototype',
  ])

  /**
   * Registers schema introspection hooks
   * @param hooks describe and JSON Schema builders
   */
  public static registerDescriber(hooks: SchemaDescriberHooks): void {
    Schema.describer = hooks
  }

  /**
   * Every field in wire order
   */
  public readonly entries: readonly SchemaEntry[]

  /**
   * Whether any field has rules past what its encoding ensures
   */
  public readonly ruled: boolean

  /**
   * Rules across fields
   */
  public readonly rules: readonly Rule<never>[]

  /**
   * Copies each field's value onto a packet in wire order
   */
  public readonly fill: SchemaFill

  /**
   * Checks every field against its schema rules
   */
  private readonly check: SchemaCheck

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
    this.fill = SchemaCompiler.filler(entries)
    this.check = SchemaCompiler.checker(entries)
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
    if (
      typeof packet !== 'object' ||
      packet === null ||
      Array.isArray(packet)
    ) {
      return 'Packet is invalid'
    }

    return this.check(packet) ?? this.breach(packet)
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
    const describer = Schema.describer
    if (describer === null) throw new Error('Schema describer is unavailable')

    return describer.describeSchema(this)
  }

  /**
   * Standard JSON Schema representation of this schema
   */
  public toJsonSchema(): JsonSchemaObject {
    const describer = Schema.describer
    if (describer === null) throw new Error('Schema describer is unavailable')

    return describer.toJsonSchema(this)
  }
}
