import { Compiled } from '../compiled/index.ts'
import { FallbackField } from '../field/fallback/index.ts'
import type { Rule } from '../field/rule/index.ts'
import { InvalidPolicy, type InvalidOptions } from '../invalid/index.ts'
import {
  Schema,
  type Fields,
  type Input,
  type SchemaEntry,
  type SchemaType,
  type Values,
} from '../schema/index.ts'

/**
 * Result of validating raw values and building a packet
 */
export type PacketAttempt<P> =
  | {
      /**
       * Whether validation succeeded
       */
      readonly ok: true

      /**
       * Built packet instance
       */
      readonly packet: P
    }
  | {
      /**
       * Whether validation succeeded
       */
      readonly ok: false

      /**
       * First validation failure message
       */
      readonly reason: string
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
 * Defines packet classes from their fields
 * @class
 */
export class Packet {
  /**
   * Every base class handed out by Packet.of
   */
  private static readonly bases: Set<unknown> = new Set<unknown>()

  /**
   * Only static builders
   */
  private constructor() {
    return
  }

  /**
   * Positional constructor for a plain Packet.of subclass, or null
   * @param type the packet class
   */
  public static maker<P>(type: SchemaType<P>): unknown {
    if (!Packet.isPlain(type)) return null

    const entries = type.schema.entries
    const args: string[] = []
    const assigns: string[] = []
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const name = `v${String(index)}`
      args.push(name)
      assigns.push(`this[${Compiled.key(entry.name)}] = ${name}`)
    }

    return Compiled.tryBuild<unknown>(
      ['prototype'],
      [type.prototype],
      [
        `function PacketInstance(${args.join(', ')}) {`,
        ...assigns,
        '}',
        'PacketInstance.prototype = prototype',
        'return PacketInstance',
      ].join('\n'),
    )
  }

  /**
   * Whether a packet class has no custom constructor, fields or from override
   * @param type the packet class
   */
  private static isPlain<P>(type: SchemaType<P>): boolean {
    const candidate: unknown = type
    if (typeof candidate !== 'function') return false
    if (Packet.bases.has(candidate)) return true

    const base: unknown = Object.getPrototypeOf(candidate)
    if (!Packet.bases.has(base)) return false
    if (type.from !== (base as SchemaType<unknown>).from) return false

    return Packet.hasEmptyBody(Function.prototype.toString.call(candidate))
  }

  /**
   * Whether a class source string has an empty class body
   * @param source stringified class definition
   */
  private static hasEmptyBody(source: string): boolean {
    if (!source.startsWith('class') || !source.endsWith('}')) return false

    let parens = 0
    let brackets = 0
    let braces = 0
    let bodyStart = -1

    for (let index = 5; index < source.length; index++) {
      const code = source.charCodeAt(index)
      if (code === 0x27 || code === 0x22 || code === 0x60) {
        index += 1
        while (index < source.length) {
          const inner = source.charCodeAt(index)
          if (inner === 0x5c) {
            index += 2
            continue
          }

          if (inner === code) break
          if (
            code === 0x60 &&
            inner === 0x24 &&
            source.charCodeAt(index + 1) === 0x7b
          ) {
            return false
          }

          index += 1
        }

        continue
      }

      if (code === 0x2f) {
        const next = source.charCodeAt(index + 1)
        if (next === 0x2f) {
          index += 2
          while (index < source.length && source.charCodeAt(index) !== 0x0a) {
            index += 1
          }

          continue
        }

        if (next === 0x2a) {
          const close = source.indexOf('*/', index + 2)
          if (close < 0) return false
          index = close + 1
          continue
        }
      }

      if (code === 0x28) parens += 1
      else if (code === 0x29) parens -= 1
      else if (code === 0x5b) brackets += 1
      else if (code === 0x5d) brackets -= 1
      else if (code === 0x7b) {
        if (parens === 0 && brackets === 0 && braces === 0) {
          bodyStart = index
          break
        }

        braces += 1
      } else if (code === 0x7d) {
        braces -= 1
      }
    }

    if (bodyStart < 0) return false

    for (let index = bodyStart + 1; index < source.length - 1; index++) {
      const code = source.charCodeAt(index)
      if (code !== 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
        return false
      }
    }

    return true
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
    Packet.bases.add(defined)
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
