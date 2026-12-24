import { Runtime } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import { DateField } from '../../../../field/date/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { MessagePackWriter } from '../../writer/index.ts'
import { ShapeBytes } from '../bytes/index.ts'
import type { ShapePlan } from '../plan/index.ts'

/**
 * Generates scalar MessagePack read and key-matching statements
 * @class
 */
export class ShapeReaders {
  /**
   * Statements decoding a scalar field value into an existing variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  public static emitScalar(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null {
    if (field instanceof NumberField && !field.whole) {
      const headVar = `fh_${tag}`
      const guard =
        !field.narrowed && field.kind === 'float64'
          ? `if (!Number.isFinite(${value})) return null`
          : `if (!Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}) return null`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `if (${headVar} < 0x80) ${value} = ${headVar}`,
        `else if (${headVar} >= 0xe0) ${value} = ${headVar} - 0x100`,
        `else if (${headVar} === 0xca) { if (at + 4 > end) return null; ${ShapeBytes.emitReadFloat32(value)} }`,
        `else if (${headVar} === 0xcb) { if (at + 8 > end) return null; ${ShapeBytes.emitReadWord64('f64', value)} }`,
        `else if (${headVar} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
        `else if (${headVar} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
        `else if (${headVar} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
        `else if (${headVar} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
        'else return null',
        guard,
      ].join('\n')
    }

    if (field instanceof NumberField && field.whole) {
      return ShapeReaders.emitReadInt(field, value, tag)
    }

    if (field instanceof QuantizedField) {
      const headVar = `fh_${tag}`
      const min = String(field.min)
      const max = String(field.max)
      const steps = String(field.steps)
      const step = String(field.precision)
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `if (${headVar} < 0x80) ${value} = ${headVar}`,
        `else if (${headVar} >= 0xe0) ${value} = ${headVar} - 0x100`,
        `else if (${headVar} === 0xca) { if (at + 4 > end) return null; ${ShapeBytes.emitReadFloat32(value)} }`,
        `else if (${headVar} === 0xcb) { if (at + 8 > end) return null; ${ShapeBytes.emitReadWord64('f64', value)} }`,
        `else if (${headVar} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
        `else if (${headVar} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
        `else if (${headVar} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
        `else if (${headVar} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
        'else return null',
        `if (!Number.isFinite(${value})) return null`,
        `let qr_${tag} = Math.round((${value} - (${min})) / ${step})`,
        `qr_${tag} = qr_${tag} < 0 ? 0 : qr_${tag} > ${steps} ? ${steps} : qr_${tag}`,
        `const qv_${tag} = ${min} + qr_${tag} * ${step}`,
        `${value} = qv_${tag} < ${min} ? ${min} : qv_${tag} > ${max} ? ${max} : qv_${tag}`,
      ].join('\n')
    }

    if (field instanceof BigIntField) {
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      const headVar = `qh_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `if (${headVar} < 0x80) ${value} = BigInt(${headVar})`,
        `else if (${headVar} >= 0xe0) ${value} = BigInt(${headVar} - 0x100)`,
        `else if (${headVar} === 0xcf) { if (at + 8 > end) return null; ${ShapeBytes.emitReadWord64('u64', value)} }`,
        `else if (${headVar} === 0xd3) { if (at + 8 > end) return null; ${ShapeBytes.emitReadWord64('i64', value)} }`,
        `else if (${headVar} === 0xcc) { if (at >= end) return null; ${value} = BigInt(bytes[at++]) }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${value} = BigInt((bytes[at] << 8) | bytes[at + 1]); at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${value} = BigInt(((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0); at += 4 }`,
        `else if (${headVar} === 0xd0) { if (at >= end) return null; ${value} = BigInt((bytes[at++] << 24) >> 24) }`,
        `else if (${headVar} === 0xd1) { if (at + 2 > end) return null; ${value} = BigInt((((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16); at += 2 }`,
        `else if (${headVar} === 0xd2) { if (at + 4 > end) return null; ${value} = BigInt((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]); at += 4 }`,
        'else return null',
        `if (${value} < ${min} || ${value} > ${max}) return null`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        'if (at >= end) return null',
        `const b_${tag} = bytes[at++]`,
        `if (b_${tag} !== 0xc2 && b_${tag} !== 0xc3) return null`,
        `${value} = b_${tag} === 0xc3`,
      ].join('\n')
    }

    if (field instanceof UuidField) {
      const headVar = `uh_${tag}`
      const lenVar = `ul_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `let ${lenVar}`,
        `if (${headVar} === 0xc4) { if (at >= end) return null; ${lenVar} = bytes[at++] }`,
        `else if (${headVar} === 0xc5) { if (at + 2 > end) return null; ${lenVar} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xc6) { if (at + 4 > end) return null; ${lenVar} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
        'else return null',
        `if (${lenVar} !== 16 || at + 16 > end) return null`,
        `${value} = Uuid.readBytes(bytes, at)`,
        'at += 16',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      const headVar = `fh_${tag}`
      const maskVar = `fm_${tag}`
      const props = field.names.map((name: string, index: number): string => {
        const bit = String((1 << index) >>> 0)
        return `${Compiled.key(name)}: ((${maskVar} & ${bit}) !== 0)`
      })
      const lines = [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `let ${maskVar}`,
        `if (${headVar} < 0x80) ${maskVar} = ${headVar}`,
        `else if (${headVar} === 0xcc) { if (at >= end) return null; ${maskVar} = bytes[at++] }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${maskVar} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${maskVar} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
        'else return null',
      ]
      if (field.names.length < 32) {
        lines.push(
          `if (((${maskVar} >>> 0) & ~${String(field.validMask)}) !== 0) return null`,
        )
      }

      lines.push(`${value} = { ${props.join(', ')} }`)
      return lines.join('\n')
    }

    if (field instanceof DateField) {
      const msVar = `dm_${tag}`
      return [
        `let ${msVar}`,
        ShapeReaders.emitReadWideInt(msVar, tag, field.minMs, field.maxMs),
        `${value} = new Date(${msVar})`,
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      if (field.names.length <= 12) {
        const writer = new MessagePackWriter()
        const encoded = field.names.map((name: string): Uint8Array =>
          writer.write(name).slice(),
        )
        if (encoded.every((bytes: Uint8Array): boolean => bytes.length <= 32)) {
          const branches = field.names.map(
            (name: string, index: number): string => {
              const wire = encoded[index]
              if (wire === undefined) return ''

              const prefix = index === 0 ? 'if' : 'else if'
              return `${prefix} (${ShapeReaders.emitKeyCondition(wire)}) { ${value} = ${Compiled.key(name)}; at += ${String(wire.length)} }`
            },
          )
          return [...branches, 'else return null'].join('\n')
        }
      }

      const choiceParam = plan.bindConst('ch_', field)
      return [
        ShapeReaders.emitReadRawString(value, tag),
        `if (${choiceParam}.indexOf(${value}) < 0) return null`,
      ].join('\n')
    }

    if (field instanceof LiteralField) {
      const litVar = plan.bindConst('lv_', field.value)
      const litBytes = new MessagePackWriter().write(field.value).slice()
      return [ShapeReaders.emitKeyMatch(litBytes), `${value} = ${litVar}`].join(
        '\n',
      )
    }

    if (field instanceof TextField) {
      return ShapeReaders.emitReadString(field, value, tag, plan)
    }

    if (field instanceof BytesField) {
      return ShapeReaders.emitReadBytes(field, value, tag)
    }

    return null
  }

  /**
   * Statements checking the next bytes match a pre-encoded byte sequence
   * @param key pre-encoded bytes
   */
  public static emitKeyMatch(key: Uint8Array): string {
    return `if (${ShapeReaders.emitKeyTest(key)}) return null\nat += ${String(key.length)}`
  }

  /**
   * Boolean expression matching a pre-encoded byte sequence
   * @param key pre-encoded bytes
   */
  public static emitKeyCondition(key: Uint8Array): string {
    const length = key.length
    const checks: string[] = [`at + ${String(length)} <= end`]
    for (let index = 0; index < length; index++) {
      checks.push(`bytes[at + ${String(index)}] === ${String(key[index] ?? 0)}`)
    }

    return checks.join(' && ')
  }

  /**
   * Condition that holds for any bytes but the pre-encoded ones
   * @param key pre-encoded bytes
   */
  public static emitKeyTest(key: Uint8Array): string {
    const length = key.length
    const checks: string[] = [`at + ${String(length)} > end`]
    for (let index = 0; index < length; index++) {
      checks.push(`bytes[at + ${String(index)}] !== ${String(key[index] ?? 0)}`)
    }

    return checks.join(' || ')
  }

  /**
   * Statements decoding any MessagePack integer into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  public static emitReadInt(
    field: NumberField,
    value: string,
    tag: string,
  ): string {
    const head = `ih_${tag}`
    const min = String(field.min)
    const max = String(field.max)
    const lines = [
      'if (at >= end) return null',
      `const ${head} = bytes[at++]`,
      `if (${head} < 0x80) ${value} = ${head}`,
      `else if (${head} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
      `else if (${head} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (${head} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
    ]
    if (field.min < 0) {
      lines.push(
        `else if (${head} >= 0xe0) ${value} = ${head} - 0x100`,
        `else if (${head} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
        `else if (${head} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
        `else if (${head} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
      )
    }

    if (field.kind === 'varint' || field.kind === 'varuint') {
      lines.push(
        `else if (${head} === 0xcb) { if (at + 8 > end) return null; ${ShapeBytes.emitReadWord64('f64', value)}; if (!Number.isInteger(${value})) return null }`,
        `else if (${head} === 0xcf) { if (at + 8 > end) return null; let bg_${tag}; ${ShapeBytes.emitReadWord64('u64', `bg_${tag}`)}; if (bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
        `else if (${head} === 0xd3) { if (at + 8 > end) return null; let bg_${tag}; ${ShapeBytes.emitReadWord64('i64', `bg_${tag}`)}; if (bg_${tag} < -9007199254740991n || bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
      )
    }

    lines.push(
      'else return null',
      `if (${value} < ${min} || ${value} > ${max}) return null`,
    )
    return lines.join('\n')
  }

  /**
   * Statements decoding any safe-integer MessagePack value into an existing variable
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param min smallest allowed value
   * @param max largest allowed value
   */
  public static emitReadWideInt(
    value: string,
    tag: string,
    min: number,
    max: number,
  ): string {
    const head = `wh_${tag}`
    return [
      'if (at >= end) return null',
      `const ${head} = bytes[at++]`,
      `if (${head} < 0x80) ${value} = ${head}`,
      `else if (${head} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
      `else if (${head} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (${head} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
      `else if (${head} >= 0xe0) ${value} = ${head} - 0x100`,
      `else if (${head} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
      `else if (${head} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
      `else if (${head} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
      `else if (${head} === 0xcb) { if (at + 8 > end) return null; ${ShapeBytes.emitReadWord64('f64', value)}; if (!Number.isInteger(${value})) return null }`,
      `else if (${head} === 0xcf) { if (at + 8 > end) return null; let bg_${tag}; ${ShapeBytes.emitReadWord64('u64', `bg_${tag}`)}; if (bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
      `else if (${head} === 0xd3) { if (at + 8 > end) return null; let bg_${tag}; ${ShapeBytes.emitReadWord64('i64', `bg_${tag}`)}; if (bg_${tag} < -9007199254740991n || bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
      'else return null',
      `if (${value} < ${String(min)} || ${value} > ${String(max)}) return null`,
    ].join('\n')
  }

  /**
   * Statements decoding a number held as a string
   * @param field what the number can be
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param read name of its plain reader
   */
  public static emitReadNumberKey(
    field: NumberField,
    value: string,
    tag: string,
    read: string,
  ): string {
    const text = [
      ShapeReaders.emitSlice(value, tag),
      `try { ${value} = ${read}(${value}) } catch { return null }`,
    ]
    if (field.rules.length > 0) {
      return [
        ShapeReaders.emitStringHead(tag),
        ...text,
        `at += sl_${tag}`,
      ].join('\n')
    }

    return [
      ShapeReaders.emitStringHead(tag),
      `${value} = Shape.readWhole(bytes, at, sl_${tag})`,
      `if (${value} < ${String(Math.max(0, field.min))} || ${value} > ${String(field.max)}) {`,
      ...text,
      '}',
      `at += sl_${tag}`,
    ].join('\n')
  }

  /**
   * Statements decoding any MessagePack string into an existing variable
   * @param value target variable name
   * @param tag suffix for helper variables
   */
  public static emitReadRawString(value: string, tag: string): string {
    return [
      ShapeReaders.emitStringHead(tag),
      ShapeReaders.emitSlice(value, tag),
      `at += sl_${tag}`,
    ].join('\n')
  }

  /**
   * Statement taking a string's text once its length is known
   * @param value target variable name
   * @param tag suffix for helper variables
   */
  private static emitSlice(value: string, tag: string): string {
    return Runtime.isBun
      ? `${value} = sl_${tag} === 0 ? '' : runtimeBytes.utf8Slice(bytes, at, at + sl_${tag})`
      : `${value} = sl_${tag} === 0 ? '' : sl_${tag} <= 24 ? Shape.readShortString(bytes, at, sl_${tag}) : runtimeBytes.utf8Slice(bytes, at, at + sl_${tag})`
  }

  /**
   * Statements reading how long a MessagePack string is
   * @param tag suffix for helper variables
   */
  private static emitStringHead(tag: string): string {
    return [
      'if (at >= end) return null',
      `const sh_${tag} = bytes[at++]`,
      `let sl_${tag}`,
      `if ((sh_${tag} & 0xe0) === 0xa0) sl_${tag} = sh_${tag} & 0x1f`,
      `else if (sh_${tag} === 0xd9) { if (at >= end) return null; sl_${tag} = bytes[at++] }`,
      `else if (sh_${tag} === 0xda) { if (at + 2 > end) return null; sl_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (sh_${tag} === 0xdb) { if (at + 4 > end) return null; sl_${tag} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
      'else return null',
      `if (at + sl_${tag} > end) return null`,
    ].join('\n')
  }

  /**
   * Statements decoding a MessagePack string with length and content checks
   * @param field the text field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  public static emitReadString(
    field: TextField,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string {
    const lines = [
      'if (at >= end) return null',
      `const sh_${tag} = bytes[at++]`,
      `let sl_${tag}`,
      `if ((sh_${tag} & 0xe0) === 0xa0) sl_${tag} = sh_${tag} & 0x1f`,
      `else if (sh_${tag} === 0xd9) { if (at >= end) return null; sl_${tag} = bytes[at++] }`,
      `else if (sh_${tag} === 0xda) { if (at + 2 > end) return null; sl_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (sh_${tag} === 0xdb) { if (at + 4 > end) return null; sl_${tag} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
      'else return null',
      `if (at + sl_${tag} > end) return null`,
    ]
    if (field.min > 0) {
      lines.push(`if (sl_${tag} < ${String(field.min)}) return null`)
    }

    if (field.max !== null) {
      lines.push(`if (sl_${tag} > ${String(3 * field.max)}) return null`)
    }

    lines.push(
      Runtime.isBun
        ? `${value} = sl_${tag} === 0 ? '' : runtimeBytes.utf8Slice(bytes, at, at + sl_${tag})`
        : `${value} = sl_${tag} === 0 ? '' : sl_${tag} <= 24 ? Shape.readShortString(bytes, at, sl_${tag}) : runtimeBytes.utf8Slice(bytes, at, at + sl_${tag})`,
      `at += sl_${tag}`,
    )

    const checks: string[] = []
    if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
    if (field.max !== null) {
      checks.push(`${value}.length > ${String(field.max)}`)
    }

    if (checks.length > 0) {
      lines.push(`if (${checks.join(' || ')}) return null`)
    }

    if (field.hasContentCheck) {
      const textParam = plan.bindConst('tf_', field)
      lines.push(
        `if (${textParam}.checkContent(${value}) !== null) return null`,
      )
    }

    return lines.join('\n')
  }

  /**
   * Statements decoding a MessagePack bin value into an existing variable
   * @param field the bytes field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  public static emitReadBytes(
    field: BytesField,
    value: string,
    tag: string,
  ): string {
    const checks: string[] = []
    if (field.min > 0) checks.push(`bl_${tag} < ${String(field.min)}`)
    if (field.max !== null) checks.push(`bl_${tag} > ${String(field.max)}`)

    return [
      'if (at >= end) return null',
      `const bh_${tag} = bytes[at++]`,
      `let bl_${tag}`,
      `if (bh_${tag} === 0xc4) { if (at >= end) return null; bl_${tag} = bytes[at++] }`,
      `else if (bh_${tag} === 0xc5) { if (at + 2 > end) return null; bl_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (bh_${tag} === 0xc6) { if (at + 4 > end) return null; bl_${tag} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
      'else return null',
      `if (at + bl_${tag} > end) return null`,
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
      `${value} = Shape.copySlice(bytes, at, bl_${tag})`,
      `at += bl_${tag}`,
    ].join('\n')
  }
}
