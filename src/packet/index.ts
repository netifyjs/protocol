import { Compiled } from '../compiled/index.ts'
import type { Rule } from '../field/rule/index.ts'
import {
  Schema,
  type Fields,
  type Input,
  type SchemaType,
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
   * Every base class handed out by Packet.of
   */
  private static readonly bases: Set<unknown> = new Set<unknown>()

  /**
   * Matches an empty subclass with no own constructor or field initialisers
   */
  private static readonly emptySubclass: RegExp = /^class\s+[^{]*\{\s*\}$/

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

    return Compiled.build<unknown>(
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

    return Packet.emptySubclass.test(
      Function.prototype.toString.call(candidate),
    )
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
    }
    Packet.bases.add(defined)
    return defined as unknown as PacketClass<F>
  }
}
