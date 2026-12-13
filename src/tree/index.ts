import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { Compiled } from '../compiled/index.ts'
import type { FieldType } from '../field/base/index.ts'
import { BigIntField } from '../field/bigint/index.ts'
import { BooleanField } from '../field/boolean/index.ts'
import { BytesField } from '../field/bytes/index.ts'
import { ChoiceField } from '../field/choice/index.ts'
import { CustomField } from '../field/custom/index.ts'
import { DateField } from '../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedVariants,
} from '../field/discriminated/index.ts'
import { FallbackField } from '../field/fallback/index.ts'
import { FlagsField } from '../field/flags/index.ts'
import { JsonField } from '../field/json/index.ts'
import { ListField } from '../field/list/index.ts'
import { LiteralField } from '../field/literal/index.ts'
import { MapField } from '../field/map/index.ts'
import { NestedField } from '../field/nested/index.ts'
import { NumberField } from '../field/number/index.ts'
import { OptionalField } from '../field/optional/index.ts'
import { QuantizedField } from '../field/quantized/index.ts'
import { SetField } from '../field/set/index.ts'
import { TextField } from '../field/text/index.ts'
import { TransformField } from '../field/transform/index.ts'
import { TupleField } from '../field/tuple/index.ts'
import { UnionField } from '../field/union/index.ts'
import { UuidField } from '../field/uuid/index.ts'
import { Packet } from '../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../schema/index.ts'
import { TreeTag } from './tag/index.ts'

/**
 * How unknown fields are handled during tree decoding
 */
export type UnknownFields = 'reject' | 'strip'

/**
 * How leaves look in a format's plain values
 */
export type TreeStyle = {
  /**
   * Every leaf is a string, like XML text, and unions carry a tag
   */
  readonly text: boolean

  /**
   * 64 bit numbers stay bigints instead of decimal strings
   */
  readonly bigints: boolean

  /**
   * Bytes stay bytes the format already copied, instead of base64
   */
  readonly bytes: boolean

  /**
   * Policy for undeclared keys during decode, reject by default
   */
  readonly unknownFields?: UnknownFields
}

/**
 * The literal field that tells a union's packets apart
 */
type Discriminator = {
  /**
   * Its name in every packet
   */
  readonly key: string

  /**
   * Each packet by its value
   */
  readonly members: ReadonlyMap<unknown, NestedField<unknown>>
}

/**
 * Turns a plain value into a field's value
 */
type Read = (raw: unknown) => unknown

/**
 * Turns a field's value into a plain value
 */
type Write = (value: unknown) => unknown

/**
 * Tries a plain value as one union member, giving its value or a miss
 */
type Probe = (raw: unknown) => unknown

/**
 * Reads a whole packet off a plain object
 */
type Decode<P> = (raw: unknown, skip: string | null) => P

/**
 * Writes a whole packet onto a plain object
 */
type Encode = (packet: object, target: Record<string, unknown>) => void

/**
 * A packet's schema turned into steps between plain values and packets
 * @class
 */
export class TreeShape<P> {
  /**
   * Plain numbers in JSON's grammar
   */
  private static readonly decimal: RegExp =
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

  /**
   * Plain whole numbers that fit 64 bits
   */
  private static readonly whole: RegExp = /^-?\d{1,20}$/

  /**
   * What a probe gives for a value its member doesn't read
   */
  private static readonly miss: unique symbol = Symbol('miss')

  /**
   * Stands in for the compiled steps while a packet that holds itself is built
   */
  private static readonly unready = (): never => {
    throw new Error('Shape is still being built')
  }

  /**
   * Hands a value on untouched for the field's rules to judge
   * @param raw what the wire carried
   */
  private static readonly same = (raw: unknown): unknown => raw

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nested packet depth during decode
   */
  private static depth = 0

  /**
   * Active nested packet depth during encode
   */
  private static writeDepth = 0

  /**
   * Writes a leaf as text
   * @param value what the field holds
   */
  private static readonly print = (value: unknown): string => String(value)

  /**
   * Standard base64 encoding alphabet
   */
  private static readonly base64Alphabet: string =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

  /**
   * Lookup table from ASCII code to 6-bit base64 value, or -1
   */
  private static readonly base64Table: Int8Array = TreeShape.buildBase64Table()

  /**
   * Native Uint8Array.prototype.toBase64 helper, or null
   */
  private static readonly nativeToBase64:
    ((this: Uint8Array) => string) | null =
    typeof (Uint8Array.prototype as { readonly toBase64?: unknown })
      .toBase64 === 'function'
      ? (
          Uint8Array.prototype as {
            readonly toBase64: (this: Uint8Array) => string
          }
        ).toBase64
      : null

  /**
   * Native Uint8Array.fromBase64 helper, or null
   */
  private static readonly nativeFromBase64:
    ((text: string) => Uint8Array) | null =
    typeof (Uint8Array as { readonly fromBase64?: unknown }).fromBase64 ===
    'function'
      ? (
          Uint8Array as {
            readonly fromBase64: (text: string) => Uint8Array
          }
        ).fromBase64
      : null

  /**
   * Writes bytes as base64
   * @param value what the field holds
   */
  private static readonly encodeBase64 = (value: unknown): string =>
    TreeShape.toBase64(value as Uint8Array)

  /**
   * A number, or a small bigint some MessagePack encoders send
   * @param raw what the wire carried
   */
  private static readonly number = (raw: unknown): unknown => {
    if (typeof raw !== 'bigint') return raw
    if (raw > BigInt(Number.MAX_SAFE_INTEGER)) return raw
    if (raw < BigInt(Number.MIN_SAFE_INTEGER)) return raw

    return Number(raw)
  }

  /**
   * A number written out as decimal text
   * @param raw what the wire carried
   */
  private static readonly decimalText = (raw: unknown): unknown => {
    if (typeof raw !== 'string' || !TreeShape.decimal.test(raw)) return raw

    return Number(raw)
  }

  /**
   * A 64 bit number written out as whole decimal text
   * @param raw what the wire carried
   */
  private static readonly wholeText = (raw: unknown): unknown => {
    if (typeof raw !== 'string' || !TreeShape.whole.test(raw)) return raw

    return BigInt(raw)
  }

  /**
   * A 64 bit number, as a bigint, a safe whole number or decimal text
   * @param raw what the wire carried
   */
  private static readonly bigint = (raw: unknown): unknown => {
    if (typeof raw === 'number' && Number.isSafeInteger(raw)) {
      return BigInt(raw)
    }

    return TreeShape.wholeText(raw)
  }

  /**
   * A flag written out as text
   * @param raw what the wire carried
   */
  private static readonly flagText = (raw: unknown): unknown => {
    if (raw === 'true' || raw === '1') return true
    if (raw === 'false' || raw === '0') return false

    return raw
  }

  /**
   * Builds a reader for JSON held as text, enforcing depth and unique keys
   * @param depth deepest nesting allowed
   */
  private static jsonReader(depth: number): Read {
    return (raw: unknown): unknown => {
      if (typeof raw !== 'string') return raw

      JsonField.scan(raw, depth, 'Value is too deep')
      try {
        return JSON.parse(raw)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }
    }
  }

  /**
   * The packet class it builds
   */
  private readonly type: SchemaType<P>

  /**
   * Field names in schema order
   */
  private readonly names: string[]

  /**
   * Whether each field may be left out
   */
  private readonly optional: boolean[]

  /**
   * Whether each field's name is also on every object's prototype
   */
  private readonly inherited: boolean[]

  /**
   * How each field is read
   */
  private readonly reads: Read[]

  /**
   * How each field is written
   */
  private readonly writes: Write[]

  /**
   * Reads a whole packet, compiled once every field is in
   */
  private decoder: Decode<P>

  /**
   * Reads a whole packet off an object already known to be plain
   */
  private plainDecoder: Decode<P>

  /**
   * Writes a whole packet, compiled once every field is in
   */
  private encoder: Encode

  /**
   * @param type the packet class it builds
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.names = []
    this.optional = []
    this.inherited = []
    this.reads = []
    this.writes = []
    this.decoder = TreeShape.unready
    this.plainDecoder = TreeShape.unready
    this.encoder = TreeShape.unready
  }

  /**
   * Compiles a packet class and every packet nested in it
   * @param type the packet class
   * @param style how leaves look
   * @param known shapes compiled so far, for packets that hold themselves
   */
  public static of<P>(
    type: SchemaType<P>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>> = new Map<
      unknown,
      TreeShape<unknown>
    >(),
  ): TreeShape<P> {
    const found = known.get(type)
    if (found !== undefined) return found as TreeShape<P>

    const shape = new TreeShape<P>(type)
    known.set(type, shape)

    for (const entry of type.schema.entries) {
      shape.compile(entry, style, known)
    }

    shape.seal(style)
    return shape
  }

  /**
   * Whether a value is a plain object a format handed back
   * @param raw anything parsed off the wire
   */
  public static plain(raw: unknown): raw is Record<string, unknown> {
    if (typeof raw !== 'object' || raw === null) return false

    const prototype: unknown = Object.getPrototypeOf(raw)
    return prototype === Object.prototype || prototype === null
  }

  /**
   * Reads a whole packet, checking every rule and refusing strangers
   * @param raw a plain object off the wire
   * @param skip a key the format uses itself, or null
   */
  public read(raw: unknown, skip: string | null = null): P {
    return this.decoder(raw, skip)
  }

  /**
   * Reads a whole packet off an object already checked to be plain
   * @param raw a plain object off the wire
   * @param skip a key the format uses itself, or null
   */
  public readPlain(
    raw: Readonly<Record<string, unknown>>,
    skip: string | null = null,
  ): P {
    return this.plainDecoder(raw, skip)
  }

  /**
   * Writes a whole packet's fields onto a plain object, refusing values that break a rule
   * @param packet what's being sent
   * @param target where the fields go
   */
  public write(packet: object, target: Record<string, unknown>): void {
    this.encoder(packet, target)
  }

  /**
   * Compiles the read and write steps into one function each
   * @param style how leaves look
   */
  private seal(style: TreeStyle): void {
    const entries = this.type.schema.entries
    const keys = this.names.map((name: string): string => Compiled.key(name))
    const check = (failure: string): string =>
      this.type.schema.rules.length > 0
        ? `const reason = schema.breach(packet)\nif (reason !== null) throw new ${failure}(reason)`
        : ''

    const strip = style.unknownFields === 'strip'
    const steps = keys.map((key: string, index: number): string => {
      const at = String(index)
      const take =
        this.inherited[index] === true
          ? `Object.hasOwn(raw, ${key}) ? raw[${key}] : undefined`
          : `raw[${key}]`
      const missing =
        this.optional[index] === true
          ? ''
          : ` else { throw new Failure('Field is missing') }`
      const field = entries[index]?.field
      const fast =
        field === undefined
          ? null
          : TreeShape.inlineRead(field, style, `a${at}`)
      const readLine =
        fast === null
          ? `const v${at} = r${at}(a${at})`
          : `const v${at} = ${fast} ? a${at} : r${at}(a${at})`

      if (strip) {
        const requiredCheck =
          this.optional[index] === true
            ? ''
            : `if (a${at} === undefined) throw new Failure('Field is missing')\n`
        return [`const a${at} = ${take}`, `${requiredCheck}${readLine}`].join(
          '\n',
        )
      }

      return [
        `const a${at} = ${take}`,
        `if (a${at} !== undefined) { found += 1 }${missing}`,
        readLine,
      ].join('\n')
    })
    const maker = Packet.maker<P>(this.type)
    const buildPacket =
      maker === null
        ? `type.from({ ${keys.map((key: string, index: number): string => `${key}: v${String(index)}`).join(', ')} })`
        : `new make(${keys.map((_: string, index: number): string => `v${String(index)}`).join(', ')})`

    const bodyLines = strip
      ? [
          "if (Object.hasOwn(raw, '__proto__') || Object.hasOwn(raw, 'constructor') || Object.hasOwn(raw, 'prototype')) throw new Failure('Key is invalid')",
          ...steps,
          `const packet = ${buildPacket}`,
          check('Failure'),
          'return packet',
        ]
      : [
          'let found = skip !== null && Object.hasOwn(raw, skip) && raw[skip] !== undefined ? 1 : 0',
          ...steps,
          'let total = 0',
          'for (const ignored in raw) total += 1',
          "if (total !== found) throw new Failure('Field is unknown')",
          `const packet = ${buildPacket}`,
          check('Failure'),
          'return packet',
        ]
    const readParams = [
      'type',
      'schema',
      'Shape',
      'Failure',
      ...(maker === null ? [] : ['make']),
      ...TreeShape.labels('r', this.reads.length),
    ]
    const readValues: unknown[] = [
      this.type,
      this.type.schema,
      TreeShape,
      DecoderError,
      ...(maker === null ? [] : [maker]),
      ...this.reads,
    ]

    const decoder = Compiled.tryBuild<Decode<P>>(
      readParams,
      readValues,
      [
        'return function read(raw, skip) {',
        "if (!Shape.plain(raw)) throw new Failure('Packet is invalid')",
        ...bodyLines,
        '}',
      ].join('\n'),
    )
    const plainDecoder =
      decoder === null
        ? null
        : Compiled.tryBuild<Decode<P>>(
            readParams,
            readValues,
            ['return function readPlain(raw, skip) {', ...bodyLines, '}'].join(
              '\n',
            ),
          )
    const encoder =
      plainDecoder === null
        ? null
        : Compiled.tryBuild<Encode>(
            ['schema', 'Failure', ...TreeShape.labels('w', this.writes.length)],
            [this.type.schema, EncoderError, ...this.writes],
            [
              'return function write(packet, target) {',
              check('Failure'),
              ...keys.map((key: string, index: number): string => {
                const at = String(index)
                const omitNull = entries[index]?.field instanceof OptionalField
                const guard = omitNull
                  ? `x${at} !== undefined && x${at} !== null`
                  : `x${at} !== undefined`
                return `const x${at} = w${at}(packet[${key}])\nif (${guard}) target[${key}] = x${at}`
              }),
              '}',
            ].join('\n'),
          )

    if (decoder !== null && plainDecoder !== null && encoder !== null) {
      this.decoder = decoder
      this.plainDecoder = plainDecoder
      this.encoder = encoder
      return
    }

    this.sealFallback(style)
  }

  /**
   * Installs non-compiled read and write loops for strict CSP environments
   * @param style how leaves look
   */
  private sealFallback(style: TreeStyle): void {
    const type = this.type
    const schema = type.schema
    const entries = schema.entries
    const names = this.names
    const optional = this.optional
    const inherited = this.inherited
    const reads = this.reads
    const writes = this.writes
    const strip = style.unknownFields === 'strip'
    const hasRules = schema.rules.length > 0

    const readPlain: Decode<P> = (raw: unknown, skip: string | null): P => {
      const source = raw as Readonly<Record<string, unknown>>
      let found = 0

      if (strip) {
        if (
          Object.hasOwn(source, '__proto__') ||
          Object.hasOwn(source, 'constructor') ||
          Object.hasOwn(source, 'prototype')
        ) {
          throw new DecoderError('Key is invalid')
        }
      } else if (
        skip !== null &&
        Object.hasOwn(source, skip) &&
        source[skip] !== undefined
      ) {
        found = 1
      }

      const record: Record<string, unknown> = {}
      for (let index = 0; index < names.length; index++) {
        const name = names[index]
        const read = reads[index]
        if (name === undefined || read === undefined) continue

        const value =
          inherited[index] === true
            ? Object.hasOwn(source, name)
              ? source[name]
              : undefined
            : source[name]
        if (strip) {
          if (value === undefined && optional[index] !== true) {
            throw new DecoderError('Field is missing')
          }
        } else if (value !== undefined) {
          found += 1
        } else if (optional[index] !== true) {
          throw new DecoderError('Field is missing')
        }

        record[name] = read(value)
      }

      if (!strip && Object.keys(source).length !== found) {
        throw new DecoderError('Field is unknown')
      }

      const packet = type.from(record)
      if (hasRules) {
        const reason = schema.breach(packet as object)
        if (reason !== null) throw new DecoderError(reason)
      }

      return packet
    }

    this.plainDecoder = readPlain
    this.decoder = (raw: unknown, skip: string | null): P => {
      if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

      return readPlain(raw, skip)
    }

    this.encoder = (packet: object, target: Record<string, unknown>): void => {
      if (hasRules) {
        const reason = schema.breach(packet)
        if (reason !== null) throw new EncoderError(reason)
      }

      const source = packet as Readonly<Record<string, unknown>>
      for (let index = 0; index < names.length; index++) {
        const name = names[index]
        const write = writes[index]
        if (name === undefined || write === undefined) continue

        const value = write(source[name])
        const omitNull = entries[index]?.field instanceof OptionalField
        if (
          omitNull ? value !== undefined && value !== null : value !== undefined
        ) {
          target[name] = value
        }
      }
    }
  }

  /**
   * Inline acceptance test for a plain value that needs no conversion, or null
   * @param field what it holds
   * @param style how leaves look
   * @param value local variable holding the raw value
   */
  private static inlineRead(
    field: FieldType<unknown>,
    style: TreeStyle,
    value: string,
  ): string | null {
    if (field.rules.length > 0) return null
    if (field instanceof NumberField && !style.text) {
      const min = String(field.min)
      const max = String(field.max)
      if (!field.whole) {
        return `typeof ${value} === 'number' && Number.isFinite(${value}) && ${value} >= ${min} && ${value} <= ${max}`
      }

      if (field.kind === 'uint32') {
        return `typeof ${value} === 'number' && (${value} >>> 0) === ${value} && ${value} >= ${min} && ${value} <= ${max}`
      }

      if (field.kind === 'varint' || field.kind === 'varuint') {
        return `typeof ${value} === 'number' && Number.isInteger(${value}) && ${value} >= ${min} && ${value} <= ${max}`
      }

      return `typeof ${value} === 'number' && (${value} | 0) === ${value} && ${value} >= ${min} && ${value} <= ${max}`
    }

    if (field instanceof BooleanField && !style.text) {
      return `typeof ${value} === 'boolean'`
    }

    if (field instanceof TextField && !field.hasContentCheck) {
      const checks = [`typeof ${value} === 'string'`]
      if (field.min > 0) checks.push(`${value}.length >= ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length <= ${String(field.max)}`)
      }

      return checks.join(' && ')
    }

    if (field instanceof BytesField && style.bytes) {
      const checks = [`${value} instanceof Uint8Array`]
      if (field.min > 0) checks.push(`${value}.length >= ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length <= ${String(field.max)}`)
      }

      return checks.join(' && ')
    }

    return null
  }

  /**
   * Parameter names for a run of steps
   * @param prefix letter each name starts with
   * @param count how many there are
   */
  private static labels(prefix: string, count: number): string[] {
    return Array.from(
      { length: count },
      (unused: unknown, index: number): string => `${prefix}${String(index)}`,
    )
  }

  /**
   * Adds one field's steps
   * @param entry the field and its name
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private compile(
    entry: SchemaEntry,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): void {
    this.names.push(entry.name)
    this.optional.push(
      entry.field.kind === 'optional' || entry.field.kind === 'default',
    )
    this.inherited.push(entry.name in Object.prototype)
    this.reads.push(TreeShape.reader(entry.field, style, known))
    this.writes.push(TreeShape.writer(entry.field, style, known))
  }

  /**
   * How a field is read, checked as it comes off the wire
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static reader(
    field: FieldType<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const read = TreeShape.plainReader(field, style, known)
    if (TreeShape.holder(field)) {
      if (field.rules.length === 0) return read

      return (raw: unknown): unknown => {
        const value = read(raw)
        const reason = field.breach(value)
        if (reason !== null) throw new DecoderError(reason)

        return value
      }
    }

    return (raw: unknown): unknown => {
      const value = read(raw)
      const reason = field.refusal(value)
      if (reason !== null) throw new DecoderError(reason)

      return value
    }
  }

  /**
   * How a field is read, before its rules are checked
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static plainReader(
    field: FieldType<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    if (field instanceof NumberField) {
      return style.text ? TreeShape.decimalText : TreeShape.number
    }

    if (field instanceof QuantizedField) {
      const parse = style.text ? TreeShape.decimalText : TreeShape.number
      return (raw: unknown): unknown => {
        const parsed = parse(raw)
        if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
          return parsed
        }

        return field.quantize(parsed)
      }
    }

    if (field instanceof BigIntField) {
      return style.text ? TreeShape.wholeText : TreeShape.bigint
    }

    if (field instanceof BooleanField) {
      return style.text ? TreeShape.flagText : TreeShape.same
    }

    if (field instanceof TextField || field instanceof ChoiceField) {
      return TreeShape.same
    }

    if (field instanceof BytesField) {
      return style.bytes ? TreeShape.same : TreeShape.base64(field)
    }

    if (field instanceof UuidField) {
      if (style.bytes && !style.text) {
        return (raw: unknown): unknown => {
          if (
            !(raw instanceof Uint8Array) ||
            raw.length !== UuidField.byteLength
          ) {
            return null
          }

          return UuidField.readBytes(raw, 0)
        }
      }

      return (raw: unknown): unknown => {
        if (typeof raw !== 'string' || !UuidField.isValid(raw)) return raw

        return UuidField.normalise(raw)
      }
    }

    if (FlagsField.is(field)) {
      return TreeShape.flagsReader(field, style)
    }

    if (field instanceof DateField) {
      return TreeShape.dateReader(field, style)
    }

    if (field instanceof ListField) {
      return TreeShape.listReader(field, style, known)
    }

    if (field instanceof SetField) {
      return TreeShape.setReader(field, style, known)
    }

    if (DiscriminatedField.is(field)) {
      return TreeShape.discriminatedReader(field, style, known)
    }

    if (field instanceof OptionalField) {
      const inner = TreeShape.reader(field.inner, style, known)
      return (raw: unknown): unknown =>
        raw === null || raw === undefined ? null : inner(raw)
    }

    if (field instanceof NestedField) {
      const shape = TreeShape.of<unknown>(field.type, style, known)
      return (raw: unknown): unknown => {
        if (TreeShape.depth >= TreeShape.deepest) {
          throw new DecoderError('Packet is too deep')
        }

        TreeShape.depth += 1
        try {
          return shape.read(raw)
        } finally {
          TreeShape.depth -= 1
        }
      }
    }

    if (field instanceof CustomField && field.options.parse !== undefined) {
      return field.options.parse
    }

    if (field instanceof LiteralField) {
      const value: unknown = field.value
      const text = String(value)
      return style.text
        ? (raw: unknown): unknown => (raw === text ? value : raw)
        : TreeShape.same
    }

    if (TupleField.is(field)) {
      return TreeShape.tupleReader(field, style, known)
    }

    if (field instanceof MapField) {
      return TreeShape.mapReader(field, style, known)
    }

    if (field instanceof UnionField) {
      return style.text
        ? TreeShape.tagReader(field, style, known)
        : TreeShape.unionReader(field, style, known)
    }

    if (field instanceof JsonField) {
      return style.text ? TreeShape.jsonReader(field.depth) : TreeShape.same
    }

    if (FallbackField.is(field)) {
      const inner = TreeShape.reader(field.inner, style, known)
      return (raw: unknown): unknown =>
        raw === undefined ? field.fresh() : inner(raw)
    }

    if (TransformField.is(field)) {
      return TreeShape.transformReader(field, style, known)
    }

    throw new Error('Field has no text form')
  }

  /**
   * How a field is written, after its rules are checked
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static writer(
    field: FieldType<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Write {
    if (TransformField.is(field)) {
      return TreeShape.transformWriter(field, style, known)
    }

    if (field instanceof OptionalField) {
      const inner = TreeShape.writer(field.inner, style, known)
      const hasRules = field.rules.length > 0
      return (value: unknown): unknown => {
        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        if (value === null) return style.text ? undefined : null
        return inner(value)
      }
    }

    if (field instanceof ListField) {
      const item = TreeShape.writer(field.item, style, known)
      const min = field.min
      const max = field.max
      const hasRules = field.rules.length > 0
      return (value: unknown): unknown[] => {
        if (!Array.isArray(value)) throw new EncoderError('List is invalid')

        const length = value.length
        if (length < min) throw new EncoderError('List is too short')
        if (max !== null && length > max) {
          throw new EncoderError('List is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const out = new Array<unknown>(length)
        for (let index = 0; index < length; index++) {
          out[index] = item(value[index])
        }

        return out
      }
    }

    if (field instanceof SetField) {
      const item = TreeShape.writer(field.item, style, known)
      const min = field.min
      const max = field.max
      const hasRules = field.rules.length > 0
      return (value: unknown): unknown[] => {
        if (!(value instanceof Set)) throw new EncoderError('Set is invalid')

        const size = value.size
        if (size < min) throw new EncoderError('Set is too short')
        if (max !== null && size > max) {
          throw new EncoderError('Set is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const out = new Array<unknown>(size)
        let index = 0
        for (const each of value as ReadonlySet<unknown>) {
          out[index] = item(each)
          index += 1
        }

        return out
      }
    }

    if (FlagsField.is(field)) {
      return TreeShape.flagsWriter(field, style, true)
    }

    if (DiscriminatedField.is(field)) {
      return TreeShape.discriminatedWriter(field, style, known, true)
    }

    if (TupleField.is(field)) {
      const items = field.items.map((each: FieldType<unknown>): Write =>
        TreeShape.writer(each, style, known),
      )
      const expected = items.length
      const hasRules = field.rules.length > 0
      return (value: unknown): unknown[] => {
        if (!Array.isArray(value) || value.length !== expected) {
          throw new EncoderError('Tuple is invalid')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const out = new Array<unknown>(expected)
        for (let index = 0; index < expected; index++) {
          out[index] = items[index]?.(value[index])
        }

        return out
      }
    }

    if (field instanceof MapField) {
      return TreeShape.checkedMapWriter(field, style, known)
    }

    const write = TreeShape.plainWriter(field, style, known)
    if (field.kind === 'nested') {
      return (value: unknown): unknown => {
        if (typeof value !== 'object' || value === null) {
          throw new EncoderError('Packet is invalid')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        return write(value)
      }
    }

    if (field.kind === 'union') {
      return (value: unknown): unknown => {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        return write(value)
      }
    }

    return (value: unknown): unknown => {
      const reason = field.refusal(value)
      if (reason !== null) throw new EncoderError(reason)

      return write(value)
    }
  }

  /**
   * How a field is written, once its value is known to fit
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static plainWriter(
    field: FieldType<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Write {
    if (field instanceof NumberField || field instanceof BooleanField) {
      return style.text ? TreeShape.print : TreeShape.same
    }

    if (field instanceof QuantizedField) {
      return style.text
        ? (value: unknown): string => String(field.quantize(value as number))
        : (value: unknown): number => field.quantize(value as number)
    }

    if (field instanceof BigIntField) {
      return style.text || !style.bigints ? TreeShape.print : TreeShape.same
    }

    if (field instanceof TextField || field instanceof ChoiceField) {
      return TreeShape.same
    }

    if (field instanceof BytesField) {
      return style.bytes ? TreeShape.same : TreeShape.encodeBase64
    }

    if (field instanceof UuidField) {
      if (style.bytes && !style.text) {
        return (value: unknown): Uint8Array => {
          const bytes = new Uint8Array(UuidField.byteLength)
          UuidField.writeBytes(value as string, bytes, 0)
          return bytes
        }
      }

      return (value: unknown): string => UuidField.normalise(value as string)
    }

    if (FlagsField.is(field)) {
      return TreeShape.flagsWriter(field, style, false)
    }

    if (field instanceof DateField) {
      return style.bytes && !style.text
        ? (value: unknown): number => (value as Date).getTime()
        : (value: unknown): string => (value as Date).toISOString()
    }

    if (field instanceof ListField) {
      const item = TreeShape.plainWriter(field.item, style, known)
      return (value: unknown): unknown[] =>
        (value as readonly unknown[]).map(item)
    }

    if (field instanceof SetField) {
      const item = TreeShape.plainWriter(field.item, style, known)
      return (value: unknown): unknown[] => {
        const set = value as ReadonlySet<unknown>
        const out = new Array<unknown>(set.size)
        let index = 0
        for (const each of set) {
          out[index] = item(each)
          index += 1
        }

        return out
      }
    }

    if (DiscriminatedField.is(field)) {
      return TreeShape.discriminatedWriter(field, style, known, false)
    }

    if (field instanceof OptionalField) {
      const inner = TreeShape.plainWriter(field.inner, style, known)
      return (value: unknown): unknown =>
        value === null ? (style.text ? undefined : null) : inner(value)
    }

    if (field instanceof NestedField) {
      const shape = TreeShape.of<unknown>(field.type, style, known)
      return (value: unknown): Record<string, unknown> => {
        if (TreeShape.writeDepth >= TreeShape.deepest) {
          throw new EncoderError('Value is too deep')
        }

        TreeShape.writeDepth += 1
        try {
          const target: Record<string, unknown> = {}

          shape.write(value as object, target)
          return target
        } finally {
          TreeShape.writeDepth -= 1
        }
      }
    }

    if (field instanceof CustomField && field.options.serialize !== undefined) {
      return field.options.serialize
    }

    if (field instanceof LiteralField) {
      return style.text ? TreeShape.print : TreeShape.same
    }

    if (TupleField.is(field)) {
      const items = field.items.map((item: FieldType<unknown>): Write =>
        TreeShape.plainWriter(item, style, known),
      )
      return (value: unknown): unknown[] =>
        (value as readonly unknown[]).map(
          (each: unknown, index: number): unknown => items[index]?.(each),
        )
    }

    if (field instanceof MapField) {
      return TreeShape.mapWriter(field, style, known)
    }

    if (field instanceof UnionField) {
      return TreeShape.unionWriter(field, style, known)
    }

    if (field instanceof JsonField) {
      return style.text
        ? (value: unknown): string => JSON.stringify(value)
        : TreeShape.same
    }

    if (FallbackField.is(field)) {
      return TreeShape.plainWriter(field.inner, style, known)
    }

    if (TransformField.is(field)) {
      const inner = TreeShape.plainWriter(field.inner, style, known)
      const encode = field.encode
      return (value: unknown): unknown => inner(encode(value))
    }

    throw new Error('Field has no text form')
  }

  /**
   * Whether a field holds others, each checked on its own as it's read
   * @param field any field
   */
  private static holder(field: FieldType<unknown>): boolean {
    switch (field.kind) {
      case 'list':
      case 'set':
      case 'tuple':
      case 'map':
      case 'union':
      case 'discriminated':
      case 'flags':
      case 'date':
      case 'optional':
      case 'nested':
      case 'default':
      case 'transform':
        return true
      default:
        return false
    }
  }

  /**
   * Reads the wire value, then turns it into the packet's
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static transformReader(
    field: TransformField<unknown, unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const inner = TreeShape.reader(field.inner, style, known)
    const decode = field.decode

    return (raw: unknown): unknown => {
      const wire = inner(raw)

      let value: unknown
      try {
        value = decode(wire)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }

      if (field.wireFault(value) !== null) {
        throw new DecoderError('Field is invalid')
      }

      return value
    }
  }

  /**
   * Encodes a value once, checks both forms, then writes the wire form
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static transformWriter(
    field: TransformField<unknown, unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Write {
    const inner = TreeShape.plainWriter(field.inner, style, known)

    return (value: unknown): unknown => inner(field.toWire(value))
  }

  /**
   * Reads a tuple of exactly its length
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static tupleReader(
    field: TupleField<readonly unknown[]>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const items = field.items.map((item: FieldType<unknown>): Read =>
      TreeShape.reader(item, style, known),
    )

    return (raw: unknown): unknown[] => {
      if (!Array.isArray(raw) || raw.length !== items.length) {
        throw new DecoderError('Tuple is invalid')
      }

      return items.map((item: Read, index: number): unknown =>
        item((raw as unknown[])[index]),
      )
    }
  }

  /**
   * Reads a map from an object, or from key and value pairs on text wires
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static mapReader(
    field: MapField<unknown, unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const key = TreeShape.reader(field.key, { ...style, text: true }, known)
    const item = TreeShape.reader(field.value, style, known)
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER

    if (!style.text) {
      return (raw: unknown): Map<unknown, unknown> => {
        if (!TreeShape.plain(raw)) throw new DecoderError('Map is invalid')

        const keys = Object.keys(raw)
        const length = keys.length
        if (length < min) throw new DecoderError('Map is too short')
        if (length > max) throw new DecoderError('Map is too long')

        const entries = new Map<unknown, unknown>()
        for (let index = 0; index < length; index++) {
          const rawKey = keys[index]
          if (rawKey === undefined || rawKey === '__proto__') {
            throw new DecoderError('Key is invalid')
          }

          const each = key(rawKey)
          if (entries.has(each)) throw new DecoderError('Key is repeated')

          entries.set(each, item(raw[rawKey]))
        }

        return entries
      }
    }

    return (raw: unknown): Map<unknown, unknown> => {
      if (!Array.isArray(raw)) throw new DecoderError('Map is invalid')

      const length = raw.length
      if (length < min) throw new DecoderError('Map is too short')
      if (length > max) throw new DecoderError('Map is too long')

      const entries = new Map<unknown, unknown>()
      for (let index = 0; index < length; index++) {
        const pair: unknown = raw[index]
        if (!Array.isArray(pair) || pair.length !== 2) {
          throw new DecoderError('Map is invalid')
        }

        const rawKey: unknown = pair[0]
        if (rawKey === '__proto__') throw new DecoderError('Key is invalid')

        const each = key(rawKey)
        if (entries.has(each)) throw new DecoderError('Key is repeated')

        entries.set(each, item(pair[1]))
      }

      return entries
    }
  }

  /**
   * Validates and writes a map in a single pass
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static checkedMapWriter(
    field: MapField<unknown, unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Write {
    const key = TreeShape.writer(field.key, { ...style, text: true }, known)
    const item = TreeShape.writer(field.value, style, known)
    const min = field.min
    const max = field.max
    const hasRules = field.rules.length > 0

    if (style.text) {
      return (value: unknown): unknown[][] => {
        if (!(value instanceof Map)) throw new EncoderError('Map is invalid')

        const size = value.size
        if (size < min) throw new EncoderError('Map is too short')
        if (max !== null && size > max) {
          throw new EncoderError('Map is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const out = new Array<unknown[]>(size)
        let index = 0
        for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
          if (each === '__proto__') throw new EncoderError('Key is invalid')

          out[index] = [key(each), item(entry)]
          index += 1
        }

        return out
      }
    }

    return (value: unknown): Record<string, unknown> => {
      if (!(value instanceof Map)) throw new EncoderError('Map is invalid')

      const size = value.size
      if (size < min) throw new EncoderError('Map is too short')
      if (max !== null && size > max) {
        throw new EncoderError('Map is too long')
      }

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      const target: Record<string, unknown> = {}
      for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
        if (each === '__proto__') throw new EncoderError('Key is invalid')

        target[String(key(each))] = item(entry)
      }

      return target
    }
  }

  /**
   * Writes a map as an object, or as key and value pairs on text wires
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static mapWriter(
    field: MapField<unknown, unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Write {
    const key = TreeShape.plainWriter(
      field.key,
      { ...style, text: true },
      known,
    )
    const item = TreeShape.plainWriter(field.value, style, known)

    if (style.text) {
      return (value: unknown): unknown[][] => {
        const map = value as ReadonlyMap<unknown, unknown>
        const out = new Array<unknown[]>(map.size)
        let index = 0
        for (const [each, entry] of map) {
          out[index] = [key(each), item(entry)]
          index += 1
        }

        return out
      }
    }

    return (value: unknown): Record<string, unknown> => {
      const target: Record<string, unknown> = {}
      for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
        target[String(key(each))] = item(entry)
      }

      return target
    }
  }

  /**
   * Reads a union whose value says which member it is
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static tagReader(
    field: UnionField<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const members = field.members.map((member: FieldType<unknown>): Read =>
      TreeShape.reader(member, style, known),
    )

    return (raw: unknown): unknown => {
      const member = raw instanceof TreeTag ? members[raw.index] : undefined
      if (member === undefined || !(raw instanceof TreeTag)) {
        throw new DecoderError('Union is invalid')
      }

      return member(raw.value)
    }
  }

  /**
   * Reads a union by the shape of its value
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static unionReader(
    field: UnionField<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const lists: Read[] = []
    const objects: FieldType<unknown>[] = []
    const scalars: FieldType<unknown>[] = []

    for (const member of field.members) {
      const kind = TransformField.wire(member).kind
      if (
        kind === 'nested' ||
        kind === 'map' ||
        kind === 'discriminated' ||
        (kind === 'flags' && !style.bytes)
      ) {
        objects.push(member)
        continue
      }

      if (kind === 'list' || kind === 'tuple' || kind === 'set') {
        lists.push(TreeShape.reader(member, style, known))
      } else {
        scalars.push(member)
      }
    }

    if (lists.length > 1) throw new Error('Union is ambiguous')

    const list = lists[0] ?? null
    const object = TreeShape.objectReader(objects, style, known)
    const scalar = TreeShape.scalarReader(scalars, style, known)

    return (raw: unknown): unknown => {
      if (Array.isArray(raw)) {
        if (list === null) throw new DecoderError('Value matches no member')
        return list(raw)
      }

      if (TreeShape.plain(raw)) {
        if (object === null) throw new DecoderError('Value matches no member')
        return object(raw)
      }

      return scalar(raw)
    }
  }

  /**
   * Reads whichever scalar member takes a value first, looking literals and choices up directly
   * @param members the members that aren't lists or objects
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static scalarReader(
    members: readonly FieldType<unknown>[],
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const probes = members.map((member: FieldType<unknown>): Probe =>
      TreeShape.probe(member, style, known),
    )
    const keyed = new Map<unknown, Probe>()
    const open: Probe[] = []

    for (let index = 0; index < members.length; index++) {
      const member = members[index]
      const probe = probes[index]
      if (member === undefined || probe === undefined) continue

      const values = TreeShape.values(member)
      if (values === null) {
        open.push(probe)
        continue
      }

      for (const value of values) {
        const first = probes.find(
          (each: Probe): boolean => each(value) !== TreeShape.miss,
        )
        if (first !== undefined && !keyed.has(value)) keyed.set(value, first)
      }
    }

    return (raw: unknown): unknown => {
      const direct = keyed.get(raw)
      const value =
        direct === undefined ? TreeShape.first(open, raw) : direct(raw)
      if (value === TreeShape.miss) {
        throw new DecoderError('Value matches no member')
      }

      return value
    }
  }

  /**
   * The value the first probe reads, or a miss
   * @param probes members in order
   * @param raw what the wire carried
   */
  private static first(probes: readonly Probe[], raw: unknown): unknown {
    for (const probe of probes) {
      const value = probe(raw)
      if (value !== TreeShape.miss) return value
    }

    return TreeShape.miss
  }

  /**
   * Every value a literal or choice member can hold, or null for others
   * @param member a scalar union member
   */
  private static values(member: FieldType<unknown>): readonly unknown[] | null {
    if (member instanceof LiteralField) return [member.value as unknown]
    if (ChoiceField.is(member)) return member.names

    return null
  }

  /**
   * Tries a value as one member, checking it without throwing where it can
   * @param member a scalar union member
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static probe(
    member: FieldType<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Probe {
    if (
      member.kind === 'transform' ||
      member.kind === 'custom' ||
      member.kind === 'flags' ||
      member.kind === 'date' ||
      member instanceof BytesField
    ) {
      const read = TreeShape.reader(member, style, known)
      return (raw: unknown): unknown => {
        try {
          return read(raw)
        } catch (error) {
          if (error instanceof DecoderError) return TreeShape.miss
          throw error
        }
      }
    }

    const plain = TreeShape.plainReader(member, style, known)
    return (raw: unknown): unknown => {
      const value = plain(raw)
      return member.refusal(value) === null ? value : TreeShape.miss
    }
  }

  /**
   * Reads whichever object member a raw object is, or null for none
   * @param members the members held as objects
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static objectReader(
    members: readonly FieldType<unknown>[],
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read | null {
    const only = members.length === 1 ? members[0] : undefined
    if (only !== undefined) return TreeShape.reader(only, style, known)
    if (members.length === 0) return null

    const nested = members.filter(
      (member: FieldType<unknown>): member is NestedField<unknown> =>
        member instanceof NestedField,
    )
    if (nested.length !== members.length) throw new Error('Union is ambiguous')

    const tag = TreeShape.discriminator(nested)
    if (tag === null) throw new Error('Union is ambiguous')

    const readers = new Map<unknown, Read>()
    for (const [value, member] of tag.members) {
      readers.set(value, TreeShape.reader(member, style, known))
    }

    return (raw: unknown): unknown => {
      const read = readers.get((raw as Record<string, unknown>)[tag.key])
      if (read === undefined) throw new DecoderError('Value matches no member')

      return read(raw)
    }
  }

  /**
   * A literal field every packet has under one name with its own value, or null
   * @param members packets a union can be
   */
  private static discriminator(
    members: readonly NestedField<unknown>[],
  ): Discriminator | null {
    const first = members[0]
    if (first === undefined) return null

    for (const entry of first.type.schema.entries) {
      if (!(entry.field instanceof LiteralField)) continue

      const found = new Map<unknown, NestedField<unknown>>()
      for (const member of members) {
        const field = member.type.schema.entries.find(
          (each: SchemaEntry): boolean => each.name === entry.name,
        )?.field
        if (!(field instanceof LiteralField)) break

        found.set(field.value, member)
      }

      if (found.size === members.length) {
        return { key: entry.name, members: found }
      }
    }

    return null
  }

  /**
   * Writes the member a value fits, tagged on text wires
   * @param field what it holds
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static unionWriter(
    field: UnionField<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Write {
    const members = field.members.map((member: FieldType<unknown>): Write =>
      TreeShape.plainWriter(member, style, known),
    )

    return (value: unknown): unknown => {
      const index = field.pick(value)
      const member = members[index]
      if (member === undefined) {
        throw new EncoderError('Value matches no member')
      }

      return style.text ? TreeTag.of(index, member(value)) : member(value)
    }
  }

  /**
   * Builds the ASCII lookup table for base64 decoding
   */
  private static buildBase64Table(): Int8Array {
    const table = new Int8Array(128).fill(-1)
    const alphabet = TreeShape.base64Alphabet
    for (let index = 0; index < alphabet.length; index++) {
      table[alphabet.charCodeAt(index)] = index
    }

    return table
  }

  /**
   * Encodes bytes as standard base64 text
   * @param bytes raw bytes to encode
   */
  private static toBase64(bytes: Uint8Array): string {
    if (TreeShape.nativeToBase64 !== null) {
      return TreeShape.nativeToBase64.call(bytes)
    }

    const length = bytes.length
    if (length === 0) return ''

    const alphabet = TreeShape.base64Alphabet
    const chunks: string[] = []
    let out = ''
    for (let index = 0; index < length; index += 3) {
      const first = bytes[index] ?? 0
      const hasSecond = index + 1 < length
      const hasThird = index + 2 < length
      const second = hasSecond ? (bytes[index + 1] ?? 0) : 0
      const third = hasThird ? (bytes[index + 2] ?? 0) : 0
      const combined = (first << 16) | (second << 8) | third

      out +=
        (alphabet[(combined >>> 18) & 0x3f] ?? '') +
        (alphabet[(combined >>> 12) & 0x3f] ?? '') +
        (hasSecond ? (alphabet[(combined >>> 6) & 0x3f] ?? '') : '=') +
        (hasThird ? (alphabet[combined & 0x3f] ?? '') : '=')

      if (out.length >= 4096) {
        chunks.push(out)
        out = ''
      }
    }

    if (chunks.length === 0) return out
    if (out.length > 0) chunks.push(out)
    return chunks.join('')
  }

  /**
   * Decodes standard base64 text into bytes
   * @param text base64 string to decode
   */
  private static fromBase64(text: string): Uint8Array {
    if (TreeShape.nativeFromBase64 !== null) {
      return TreeShape.nativeFromBase64(text)
    }

    const length = text.length
    if (length === 0) return new Uint8Array(0)
    if (length % 4 !== 0) throw new SyntaxError('Base64 length is invalid')

    const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
    const output = new Uint8Array((length / 4) * 3 - padding)
    const table = TreeShape.base64Table
    const fullEnd = padding > 0 ? length - 4 : length
    let write = 0

    for (let index = 0; index < fullEnd; index += 4) {
      const code0 = text.charCodeAt(index)
      const code1 = text.charCodeAt(index + 1)
      const code2 = text.charCodeAt(index + 2)
      const code3 = text.charCodeAt(index + 3)
      if ((code0 | code1 | code2 | code3) >= 128) {
        throw new SyntaxError('Base64 character is invalid')
      }

      const v0 = table[code0] ?? -1
      const v1 = table[code1] ?? -1
      const v2 = table[code2] ?? -1
      const v3 = table[code3] ?? -1
      if ((v0 | v1 | v2 | v3) < 0) {
        throw new SyntaxError('Base64 character is invalid')
      }

      output[write++] = (v0 << 2) | (v1 >>> 4)
      output[write++] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
      output[write++] = ((v2 & 0x03) << 6) | v3
    }

    if (padding > 0) {
      const code0 = text.charCodeAt(fullEnd)
      const code1 = text.charCodeAt(fullEnd + 1)
      if ((code0 | code1) >= 128) {
        throw new SyntaxError('Base64 character is invalid')
      }

      const v0 = table[code0] ?? -1
      const v1 = table[code1] ?? -1
      if ((v0 | v1) < 0) {
        throw new SyntaxError('Base64 character is invalid')
      }

      output[write++] = (v0 << 2) | (v1 >>> 4)
      if (padding === 1) {
        const code2 = text.charCodeAt(fullEnd + 2)
        if (code2 >= 128) throw new SyntaxError('Base64 character is invalid')

        const v2 = table[code2] ?? -1
        if (v2 < 0) throw new SyntaxError('Base64 character is invalid')

        output[write] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
      }
    }

    return output
  }

  /**
   * Reads base64 text, refusing text too long for the field before decoding it
   * @param field the bytes field
   */
  private static base64(field: BytesField): Read {
    const longest =
      field.max === null
        ? Number.MAX_SAFE_INTEGER
        : 4 * Math.ceil(field.max / 3)

    return (raw: unknown): unknown => {
      if (typeof raw !== 'string') return raw
      if (raw.length > longest) throw new DecoderError('Bytes are too long')

      try {
        return TreeShape.fromBase64(raw)
      } catch (cause) {
        throw new DecoderError('Bytes are invalid', { cause })
      }
    }
  }

  /**
   * Reads a list, refusing a bad count before any item
   * @param field the list
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static listReader(
    field: ListField<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const item = TreeShape.reader(field.item, style, known)
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER

    return (raw: unknown): unknown[] => {
      if (!Array.isArray(raw)) throw new DecoderError('List is invalid')
      const length = raw.length
      if (length < min) throw new DecoderError('List is too short')
      if (length > max) throw new DecoderError('List is too long')

      const out = new Array<unknown>(length)
      for (let index = 0; index < length; index++) {
        out[index] = item(raw[index])
      }

      return out
    }
  }

  /**
   * Reads a set, refusing a bad count or repeated items
   * @param field the set
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static setReader(
    field: SetField<unknown>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const item = TreeShape.reader(field.item, style, known)
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER

    return (raw: unknown): Set<unknown> => {
      if (!Array.isArray(raw)) throw new DecoderError('Set is invalid')

      const length = raw.length
      if (length < min) throw new DecoderError('Set is too short')
      if (length > max) throw new DecoderError('Set is too long')

      const out = new Set<unknown>()
      for (let index = 0; index < length; index++) {
        const each = item(raw[index])
        if (out.has(each)) throw new DecoderError('Item is repeated')

        out.add(each)
      }

      return out
    }
  }

  /**
   * Reads a flag map from a bitmask, plain boolean object or text map
   * @param field the flags field
   * @param style how leaves look
   */
  private static flagsReader(
    field: FlagsField<string>,
    style: TreeStyle,
  ): Read {
    if (style.bytes && !style.text) {
      return (raw: unknown): unknown => {
        const numeric = TreeShape.number(raw)
        if (typeof numeric !== 'number' || !field.acceptsMask(numeric)) {
          throw new DecoderError('Flags are invalid')
        }

        return field.unpack(numeric)
      }
    }

    if (!style.text) {
      return (raw: unknown): unknown => {
        const mask = field.pack(raw)
        if (mask < 0) throw new DecoderError('Flags are invalid')

        return field.unpack(mask)
      }
    }

    const names = field.names
    const count = names.length
    return (raw: unknown): unknown => {
      if (!TreeShape.plain(raw) || Object.keys(raw).length !== count) {
        throw new DecoderError('Flags are invalid')
      }

      let mask = 0
      for (let index = 0; index < count; index++) {
        const name = names[index]
        if (name === undefined || !Object.hasOwn(raw, name)) {
          throw new DecoderError('Flags are invalid')
        }

        const parsed = TreeShape.flagText(raw[name])
        if (typeof parsed !== 'boolean') {
          throw new DecoderError('Flags are invalid')
        }

        if (parsed) mask = (mask | ((1 << index) >>> 0)) >>> 0
      }

      return field.unpack(mask)
    }
  }

  /**
   * Writes a flag map as a bitmask, plain boolean object or text map
   * @param field the flags field
   * @param style how leaves look
   * @param validate whether extra rules run
   */
  private static flagsWriter(
    field: FlagsField<string>,
    style: TreeStyle,
    validate: boolean,
  ): Write {
    const names = field.names
    const hasRules = validate && field.rules.length > 0

    if (style.bytes && !style.text) {
      return (value: unknown): number => {
        const mask = field.pack(value)
        if (mask < 0) throw new EncoderError('Flags are invalid')

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        return mask
      }
    }

    if (style.text) {
      return (value: unknown): Record<string, string> => {
        const mask = field.pack(value)
        if (mask < 0) throw new EncoderError('Flags are invalid')

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const target: Record<string, string> = {}
        for (let index = 0; index < names.length; index++) {
          const name = names[index]
          if (name === undefined) continue

          const bit = (1 << index) >>> 0
          target[name] = (mask & bit) !== 0 ? 'true' : 'false'
        }

        return target
      }
    }

    return (value: unknown): unknown => {
      const mask = field.pack(value)
      if (mask < 0) throw new EncoderError('Flags are invalid')

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      return field.unpack(mask)
    }
  }

  /**
   * Reads a date from epoch milliseconds or strict ISO 8601 text
   * @param field the date field
   * @param style how leaves look
   */
  private static dateReader(field: DateField, style: TreeStyle): Read {
    const minMs = field.minMs
    const maxMs = field.maxMs

    if (style.bytes && !style.text) {
      return (raw: unknown): Date => {
        const numeric = TreeShape.number(raw)
        if (typeof numeric !== 'number' || !Number.isSafeInteger(numeric)) {
          throw new DecoderError('Date is invalid')
        }

        if (numeric < minMs || numeric > maxMs) {
          throw new DecoderError('Date is out of range')
        }

        return new Date(numeric)
      }
    }

    return (raw: unknown): Date => {
      if (typeof raw !== 'string') throw new DecoderError('Date is invalid')

      const parsed = DateField.parseIso(raw)
      if (parsed === null) throw new DecoderError('Date is invalid')

      const ms = parsed.getTime()
      if (ms < minMs || ms > maxMs) {
        throw new DecoderError('Date is out of range')
      }

      return parsed
    }
  }

  /**
   * Reads a tagged discriminated packet in constant time
   * @param field the discriminated field
   * @param style how leaves look
   * @param known shapes compiled so far
   */
  private static discriminatedReader(
    field: DiscriminatedField<DiscriminatedVariants>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
  ): Read {
    const shapes = new Map<string, TreeShape<unknown>>()
    for (const entry of field.entries) {
      shapes.set(entry.name, TreeShape.of<unknown>(entry.type, style, known))
    }

    const tag = field.tag
    return (raw: unknown): unknown => {
      if (!TreeShape.plain(raw)) throw new DecoderError('Packet is invalid')

      const tagValue = Object.hasOwn(raw, tag) ? raw[tag] : undefined
      if (typeof tagValue !== 'string') {
        throw new DecoderError('Variant is unknown')
      }

      const shape = shapes.get(tagValue)
      if (shape === undefined) throw new DecoderError('Variant is unknown')
      if (TreeShape.depth >= TreeShape.deepest) {
        throw new DecoderError('Packet is too deep')
      }

      TreeShape.depth += 1
      try {
        return shape.readPlain(raw, tag)
      } finally {
        TreeShape.depth -= 1
      }
    }
  }

  /**
   * Writes a tagged discriminated packet in constant time
   * @param field the discriminated field
   * @param style how leaves look
   * @param known shapes compiled so far
   * @param validate whether extra rules run
   */
  private static discriminatedWriter(
    field: DiscriminatedField<DiscriminatedVariants>,
    style: TreeStyle,
    known: Map<unknown, TreeShape<unknown>>,
    validate: boolean,
  ): Write {
    const shapes = new Map<
      unknown,
      { readonly name: string; readonly shape: TreeShape<unknown> }
    >()
    for (const entry of field.entries) {
      shapes.set(entry.type, {
        name: entry.name,
        shape: TreeShape.of<unknown>(entry.type, style, known),
      })
    }

    const tag = field.tag
    const hasRules = validate && field.rules.length > 0
    return (value: unknown): Record<string, unknown> => {
      if (typeof value !== 'object' || value === null) {
        throw new EncoderError('Variant is unknown')
      }

      const found = shapes.get(value.constructor)
      if (found === undefined) throw new EncoderError('Variant is unknown')

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      if (TreeShape.writeDepth >= TreeShape.deepest) {
        throw new EncoderError('Value is too deep')
      }

      TreeShape.writeDepth += 1
      try {
        const target: Record<string, unknown> = { [tag]: found.name }
        found.shape.write(value, target)
        return target
      } finally {
        TreeShape.writeDepth -= 1
      }
    }
  }
}

export { TreeTag } from './tag/index.ts'
