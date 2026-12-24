import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { Compiled } from '../../../compiled/index.ts'
import type { FieldType } from '../../../field/base/index.ts'
import { BooleanField } from '../../../field/boolean/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { NumberField } from '../../../field/number/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { Packet } from '../../../packet/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { TreeLeaves } from '../leaves/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeStyle } from '../style/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * Reads a whole packet off a plain object
 */
type Decode<P> = (raw: unknown, skip: string | null) => P

/**
 * Writes a whole packet onto a plain object
 */
type Encode = (packet: object, target: Record<string, unknown>) => void

/**
 * Compiles packet-level read and write functions with a CSP-safe fallback
 * @class
 */
export class TreeCompiler<P> {
  /**
   * Reads a whole packet, checking that the input is a plain object
   */
  public readonly decoder: Decode<P>

  /**
   * Reads a whole packet off an object already checked to be plain
   */
  public readonly plainDecoder: Decode<P>

  /**
   * Writes a whole packet onto a plain object
   */
  public readonly encoder: Encode

  /**
   * @param decoder reads a whole packet off any wire value
   * @param plainDecoder reads a whole packet off a verified plain object
   * @param encoder writes a whole packet onto a plain object
   */
  private constructor(
    decoder: Decode<P>,
    plainDecoder: Decode<P>,
    encoder: Encode,
  ) {
    this.decoder = decoder
    this.plainDecoder = plainDecoder
    this.encoder = encoder
  }

  /**
   * Compiles the read and write steps into one function each, falling back under strict CSP
   * @param type packet class being compiled
   * @param names field names in schema order
   * @param optional whether each field may be omitted
   * @param inherited whether each field name sits on Object.prototype
   * @param reads compiled field readers
   * @param writes compiled field writers
   * @param style how leaves look
   */
  public static build<P>(
    type: SchemaType<P>,
    names: readonly string[],
    optional: readonly boolean[],
    inherited: readonly boolean[],
    reads: readonly TreeRead[],
    writes: readonly TreeWrite[],
    style: TreeStyle,
  ): TreeCompiler<P> {
    const entries = type.schema.entries
    const keys = names.map((name: string): string => Compiled.key(name))
    const check = (failure: string): string =>
      type.schema.rules.length > 0
        ? `const reason = schema.breach(packet)\nif (reason !== null) throw new ${failure}(reason)`
        : ''

    const strip = style.unknownFields === 'strip'
    const steps = keys.map((key: string, index: number): string => {
      const at = String(index)
      const take =
        inherited[index] === true
          ? `Object.hasOwn(raw, ${key}) ? raw[${key}] : undefined`
          : `raw[${key}]`
      const missing =
        optional[index] === true
          ? ''
          : ` else { throw new Failure('Field is missing') }`
      const field = entries[index]?.field
      const fast =
        field === undefined
          ? null
          : TreeCompiler.inlineRead(field, style, `a${at}`)
      const readLine =
        fast === null
          ? `const v${at} = r${at}(a${at})`
          : `const v${at} = ${fast} ? a${at} : r${at}(a${at})`

      if (strip) {
        const requiredCheck =
          optional[index] === true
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
    const maker = Packet.maker<P>(type)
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
      'Leaves',
      'Failure',
      ...(maker === null ? [] : ['make']),
      ...TreeCompiler.labels('r', reads.length),
    ]
    const readValues: unknown[] = [
      type,
      type.schema,
      TreeLeaves,
      DecoderError,
      ...(maker === null ? [] : [maker]),
      ...reads,
    ]

    const decoder = Compiled.tryBuild<Decode<P>>(
      readParams,
      readValues,
      [
        'return function read(raw, skip) {',
        "if (!Leaves.plain(raw)) throw new Failure('Packet is invalid')",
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
            ['schema', 'Failure', ...TreeCompiler.labels('w', writes.length)],
            [type.schema, EncoderError, ...writes],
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
      return new TreeCompiler<P>(decoder, plainDecoder, encoder)
    }

    return TreeCompiler.fallback<P>(
      type,
      names,
      optional,
      inherited,
      reads,
      writes,
      style,
    )
  }

  /**
   * Builds non-compiled read and write loops for strict CSP environments
   * @param type packet class being compiled
   * @param names field names in schema order
   * @param optional whether each field may be omitted
   * @param inherited whether each field name sits on Object.prototype
   * @param reads compiled field readers
   * @param writes compiled field writers
   * @param style how leaves look
   */
  private static fallback<P>(
    type: SchemaType<P>,
    names: readonly string[],
    optional: readonly boolean[],
    inherited: readonly boolean[],
    reads: readonly TreeRead[],
    writes: readonly TreeWrite[],
    style: TreeStyle,
  ): TreeCompiler<P> {
    const schema = type.schema
    const entries = schema.entries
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

    const decoder: Decode<P> = (raw: unknown, skip: string | null): P => {
      if (!TreeLeaves.plain(raw)) throw new DecoderError('Packet is invalid')

      return readPlain(raw, skip)
    }

    const encoder: Encode = (
      packet: object,
      target: Record<string, unknown>,
    ): void => {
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

    return new TreeCompiler<P>(decoder, readPlain, encoder)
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
        if (!field.narrowed && field.kind === 'float64') {
          return `typeof ${value} === 'number' && Number.isFinite(${value})`
        }

        return `typeof ${value} === 'number' && Number.isFinite(${value}) && ${value} >= ${min} && ${value} <= ${max}`
      }

      if (!field.narrowed) {
        if (field.kind === 'uint8') {
          return `typeof ${value} === 'number' && (${value} & 0xff) === ${value}`
        }

        if (field.kind === 'int8') {
          return `typeof ${value} === 'number' && ((${value} << 24) >> 24) === ${value}`
        }

        if (field.kind === 'uint16') {
          return `typeof ${value} === 'number' && (${value} & 0xffff) === ${value}`
        }

        if (field.kind === 'int16') {
          return `typeof ${value} === 'number' && ((${value} << 16) >> 16) === ${value}`
        }

        if (field.kind === 'int32') {
          return `typeof ${value} === 'number' && (${value} | 0) === ${value}`
        }

        if (field.kind === 'uint32') {
          return `typeof ${value} === 'number' && (${value} >>> 0) === ${value}`
        }

        if (field.kind === 'varint') {
          return `typeof ${value} === 'number' && Number.isSafeInteger(${value})`
        }

        return `typeof ${value} === 'number' && Number.isSafeInteger(${value}) && ${value} >= 0`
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
    return Array.from<unknown, string>(
      { length: count },
      (unused: unknown, index: number): string => `${prefix}${String(index)}`,
    )
  }
}
