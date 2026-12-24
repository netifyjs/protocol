import { Runtime } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import { DateField } from '../../../../field/date/index.ts'
import { IsoDate } from '../../../../field/date/iso/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonReadContext } from '../context/index.ts'

/**
 * Emits canonical JSON byte read statements for scalar and leaf fields
 * @class
 */
export class JsonReadPrimitives {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Read statements for one scalar or leaf JSON field, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   * @param context compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    closing: number,
    context: JsonReadContext,
  ): string | null {
    if (field instanceof NumberField) {
      return field.whole
        ? JsonReadPrimitives.emitInteger(field, value, tag, closing)
        : JsonReadPrimitives.emitFloat(field, value, tag, closing)
    }

    if (field instanceof QuantizedField) {
      const min = String(field.min)
      const max = String(field.max)
      const steps = String(field.steps)
      const step = String(field.precision)
      return [
        JsonReadPrimitives.emitAnyFloat(value, tag, closing),
        `let qr_${tag} = Math.round((${value} - (${min})) / ${step})`,
        `qr_${tag} = qr_${tag} < 0 ? 0 : qr_${tag} > ${steps} ? ${steps} : qr_${tag}`,
        `const qv_${tag} = ${min} + qr_${tag} * ${step}`,
        `${value} = qv_${tag} < ${min} ? ${min} : qv_${tag} > ${max} ? ${max} : qv_${tag}`,
      ].join('\n')
    }

    if (field instanceof LiteralField) {
      const literal = `lv_${tag}`
      context.parameters.push(literal)
      context.values.push(field.value)
      return [
        JsonWire.emitByteMatch(
          JsonWire.encodeUtf8(JSON.stringify(field.value)),
        ),
        `${value} = ${literal}`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        `if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { ${value} = true; at += 4 }`,
        `else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { ${value} = false; at += 5 }`,
        'else return null',
      ].join('\n')
    }

    if (field instanceof TextField) {
      const lines = [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        JsonReadPrimitives.emitText(field, value, tag),
      ]
      if (field.hasContentCheck) {
        const textParam = `tf_${tag}`
        context.parameters.push(textParam)
        context.values.push(field)
        lines.push(
          `if (${textParam}.checkContent(${value}) !== null) return null`,
        )
      }

      return lines.join('\n')
    }

    if (field instanceof UuidField) {
      const uuidParam = `uf_${tag}`
      context.parameters.push(uuidParam)
      context.values.push(UuidField)
      return [
        'if (at + 38 > end || bytes[at] !== 0x22 || bytes[at + 37] !== 0x22) return null',
        `const uc_${tag} = ${uuidParam}.checkTextBytes(bytes, at + 1)`,
        `if (uc_${tag} < 0) return null`,
        `const us_${tag} = runtimeBytes.latin1Slice(bytes, at + 1, at + 37)`,
        `${value} = uc_${tag} === 0 ? us_${tag} : us_${tag}.toLowerCase()`,
        'at += 38',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      return JsonReadPrimitives.emitFlags(field, value, tag)
    }

    if (field instanceof DateField) {
      const dateParam = `df_${tag}`
      context.parameters.push(dateParam)
      context.values.push(DateField)
      const isoParam = `iso_${tag}`
      context.parameters.push(isoParam)
      context.values.push(IsoDate)
      return [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        `let dm_${tag} = at + ${String(IsoDate.length)} < end && bytes[at + ${String(IsoDate.length)}] === 0x22 ? ${isoParam}.read(bytes, at) : NaN`,
        `if (!Number.isNaN(dm_${tag})) {`,
        `${value} = new Date(dm_${tag})`,
        `at += ${String(IsoDate.length + 1)}`,
        '} else {',
        `const ds_${tag} = at`,
        'while (at < end) {',
        `const db_${tag} = bytes[at]`,
        `if (db_${tag} === 0x22) break`,
        `if (db_${tag} < 0x20 || db_${tag} > 0x7f || db_${tag} === 0x5c) return null`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const dl_${tag} = at - ds_${tag}`,
        `if (dl_${tag} < 20 || dl_${tag} > 27) return null`,
        `${value} = ${dateParam}.parseIso(runtimeBytes.latin1Slice(bytes, ds_${tag}, at))`,
        'at += 1',
        `if (${value} === null) return null`,
        `dm_${tag} = ${value}.getTime()`,
        '}',
        `if (dm_${tag} < ${String(field.minMs)} || dm_${tag} > ${String(field.maxMs)}) return null`,
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      if (
        field.names.length <= 12 &&
        field.names.every(
          (choice: string): boolean =>
            JsonWire.plainText.test(choice) && choice.length <= 32,
        )
      ) {
        const branches = field.names.map(
          (choice: string, index: number): string => {
            const encoded = JsonWire.encodeUtf8(`${choice}"`)
            const prefix = index === 0 ? 'if' : 'else if'
            return `${prefix} (${JsonWire.emitByteCondition(encoded)}) { ${value} = ${Compiled.key(choice)}; at += ${String(encoded.length)} }`
          },
        )
        return [
          'if (at >= end || bytes[at] !== 0x22) return null',
          'at += 1',
          ...branches,
          'else return null',
        ].join('\n')
      }

      const choiceParam = `ch_${tag}`
      context.parameters.push(choiceParam)
      context.values.push(field)
      return [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        `const cs_${tag} = at`,
        `let chh_${tag} = 0`,
        'while (at < end) {',
        `const cb_${tag} = bytes[at]`,
        `if (cb_${tag} === 0x22) break`,
        `if (cb_${tag} === 0x5c || cb_${tag} < 0x20) return null`,
        `chh_${tag} |= cb_${tag}`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const cl_${tag} = at - cs_${tag}`,
        Runtime.isBun
          ? `${value} = cl_${tag} === 0 ? '' : (chh_${tag} & 0x80) === 0 ? runtimeBytes.latin1Slice(bytes, cs_${tag}, at) : runtimeBytes.utf8Slice(bytes, cs_${tag}, at)`
          : `${value} = cl_${tag} === 0 ? '' : (chh_${tag} & 0x80) === 0 ? (cl_${tag} <= 24 ? Wire.readAscii(bytes, cs_${tag}, cl_${tag}) : runtimeBytes.latin1Slice(bytes, cs_${tag}, at)) : runtimeBytes.utf8Slice(bytes, cs_${tag}, at)`,
        'at += 1',
        `if (${choiceParam}.indexOf(${value}) < 0) return null`,
      ].join('\n')
    }

    if (field instanceof BigIntField) {
      const minParam = `bmin_${tag}`
      const maxParam = `bmax_${tag}`
      context.parameters.push(minParam, maxParam)
      context.values.push(field.min, field.max)
      return [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        `const bs_${tag} = at`,
        'if (at < end && bytes[at] === 0x2d) at += 1',
        'if (at >= end) return null',
        'if (bytes[at] === 48) { at += 1 }',
        'else if (bytes[at] >= 49 && bytes[at] <= 57) { at += 1; while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1 }',
        'else return null',
        'if (at >= end || bytes[at] !== 0x22) return null',
        `if (at - bs_${tag} > 21) return null`,
        `${value} = BigInt(runtimeBytes.latin1Slice(bytes, bs_${tag}, at))`,
        'at += 1',
        `if (${value} < ${minParam} || ${value} > ${maxParam}) return null`,
      ].join('\n')
    }

    if (field instanceof BytesField) {
      const longest =
        field.max === null
          ? Number.MAX_SAFE_INTEGER
          : 4 * Math.ceil(field.max / 3)
      const minCheck =
        field.min === 0
          ? ''
          : `if (${value}.length < ${String(field.min)}) return null`
      const maxCheck =
        field.max === null
          ? ''
          : `if (${value}.length > ${String(field.max)}) return null`
      return [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        `const ys_${tag} = at`,
        'at = Wire.findByte(bytes, 0x22, at, end)',
        'if (at < 0) return null',
        `if (at - ys_${tag} > ${String(longest)}) return null`,
        `try { ${value} = runtimeBytes.fromBase64(runtimeBytes.latin1Slice(bytes, ys_${tag}, at)) } catch { return null }`,
        `const yp_${tag} = bytes[at - 1] !== 0x3d ? 0 : bytes[at - 2] !== 0x3d ? 1 : 2`,
        `if (${value}.length !== Math.floor(((at - ys_${tag} - yp_${tag}) * 3) / 4)) {`,
        `for (let yi_${tag} = ys_${tag}; yi_${tag} < at; yi_${tag}++) if (bytes[yi_${tag}] < 0x20) return null`,
        '}',
        'at += 1',
        minCheck,
        maxCheck,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    return null
  }

  /**
   * Statements reading an unescaped JSON string off bytes into an existing variable
   * @param field the text field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  public static emitText(field: TextField, value: string, tag: string): string {
    const checks: string[] = []
    if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
    if (field.max !== null) {
      checks.push(`${value}.length > ${String(field.max)}`)
    }

    const slice = Runtime.isBun
      ? `runtimeBytes.latin1Slice(bytes, s${tag}, at)`
      : `(l${tag} <= 24 ? Wire.readAscii(bytes, s${tag}, l${tag}) : runtimeBytes.latin1Slice(bytes, s${tag}, at))`
    const read = `${value} = l${tag} === 0 ? '' : (h${tag} & 0x80) === 0 ? ${slice} : runtimeBytes.utf8Slice(bytes, s${tag}, at)`

    if (!Runtime.isBun) {
      return [
        `const s${tag} = at`,
        `let h${tag} = 0`,
        'while (at < end) {',
        `const b${tag} = bytes[at]`,
        `if (b${tag} === 0x22) break`,
        `if (b${tag} === 0x5c || b${tag} < 0x20) return null`,
        `h${tag} |= b${tag}`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const l${tag} = at - s${tag}`,
        read,
        'at += 1',
        ...(checks.length === 0
          ? []
          : [`if (${checks.join(' || ')}) return null`]),
      ].join('\n')
    }

    return [
      `const s${tag} = at`,
      `let h${tag} = 0`,
      `const m${tag} = at + ${String(JsonWire.scannedText)}`,
      `while (at < end && at < m${tag}) {`,
      `const b${tag} = bytes[at]`,
      `if (b${tag} === 0x22) break`,
      `if (b${tag} === 0x5c || b${tag} < 0x20) return null`,
      `h${tag} |= b${tag}`,
      'at += 1',
      '}',
      `if (at === m${tag}) {`,
      'at = Wire.findByte(bytes, 0x22, at, end)',
      'if (at < 0) return null',
      `${value} = runtimeBytes.utf8Slice(bytes, s${tag}, at)`,
      `if (Wire.specialText.test(${value})) return null`,
      '} else {',
      'if (at >= end) return null',
      `const l${tag} = at - s${tag}`,
      read,
      '}',
      'at += 1',
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
    ].join('\n')
  }

  /**
   * Statements reading a canonical flags object off bytes
   * @param field the flags field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitFlags(
    field: FlagsField<string>,
    value: string,
    tag: string,
  ): string | null {
    const steps: string[] = [
      `if (depth >= ${String(JsonWire.deepest)}) return null`,
      'if (at >= end || bytes[at] !== 0x7b) return null',
      'at += 1',
      `let fm_${tag} = 0`,
    ]
    const props: string[] = []
    for (let index = 0; index < field.names.length; index++) {
      const name = field.names[index]
      if (name === undefined) return null

      const keyBytes = JsonWire.encodeUtf8(
        `${index === 0 ? '' : ','}${JSON.stringify(name)}:`,
      )
      const bit = String((1 << index) >>> 0)
      props.push(`${Compiled.key(name)}: ((fm_${tag} & ${bit}) !== 0)`)
      steps.push(
        JsonWire.emitByteMatch(keyBytes),
        `if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { fm_${tag} = (fm_${tag} | ${bit}) >>> 0; at += 4 }`,
        'else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { at += 5 }',
        'else return null',
      )
    }

    steps.push(
      'if (at >= end || bytes[at] !== 0x7d) return null',
      'at += 1',
      `${value} = { ${props.join(', ')} }`,
    )
    return steps.join('\n')
  }

  /**
   * Statements reading an ASCII integer off JSON bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   */
  private static emitInteger(
    field: NumberField,
    value: string,
    tag: string,
    closing: number,
  ): string {
    const min = String(field.min)
    const max = String(field.max)
    const maxDigits = Math.min(
      16,
      Math.max(
        String(Math.abs(field.max)).length,
        String(Math.abs(field.min)).length,
      ),
    )
    const stop = `n${tag} === 0x2c || n${tag} === ${String(closing)}`
    const zeroStop = `bytes[at] !== 0x2c && bytes[at] !== ${String(closing)}`
    const lines: string[] = ['if (at >= end) return null']
    if (field.min < 0) {
      lines.push(
        `let s${tag} = false`,
        `if (bytes[at] === 0x2d) { s${tag} = true; at += 1; if (at >= end) return null }`,
      )
    }

    lines.push(
      `const d${tag} = bytes[at] - 48`,
      `if (d${tag} < 0 || d${tag} > 9) return null`,
      `${value} = d${tag}`,
      'at += 1',
      `if (d${tag} === 0) {`,
      field.min < 0
        ? `if (s${tag} || at >= end || (${zeroStop})) return null`
        : `if (at >= end || (${zeroStop})) return null`,
      '} else {',
      `let c${tag} = 1`,
      'while (at < end) {',
      `const n${tag} = bytes[at]`,
      `if (${stop}) break`,
      `const g${tag} = n${tag} - 48`,
      `if (g${tag} < 0 || g${tag} > 9) return null`,
      `if (++c${tag} > ${String(maxDigits)}) return null`,
      ...(maxDigits === 16
        ? [
            `if (c${tag} === 16 && (${value} > 900719925474099 || (${value} === 900719925474099 && g${tag} > 1))) return null`,
          ]
        : []),
      `${value} = ${value} * 10 + g${tag}`,
      'at += 1',
      '}',
      '}',
    )
    if (field.min < 0) lines.push(`if (s${tag}) ${value} = -${value}`)

    lines.push(`if (${value} < ${min} || ${value} > ${max}) return null`)
    return lines.join('\n')
  }

  /**
   * Statements reading a bounded JSON floating-point number off bytes
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   */
  private static emitFloat(
    field: NumberField,
    value: string,
    tag: string,
    closing: number,
  ): string {
    const guard =
      !field.narrowed && field.kind === 'float64'
        ? `if (!Number.isFinite(${value})) return null`
        : `if (!Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}) return null`
    return JsonReadPrimitives.emitFloatNumber(value, tag, closing, guard)
  }

  /**
   * Statements reading any finite JSON floating-point number off bytes
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   */
  private static emitAnyFloat(
    value: string,
    tag: string,
    closing: number,
  ): string {
    return JsonReadPrimitives.emitFloatNumber(
      value,
      tag,
      closing,
      `if (!Number.isFinite(${value})) return null`,
    )
  }

  /**
   * Statements scanning a JSON floating-point literal with a trailing validity check
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   * @param check final validity guard
   */
  private static emitFloatNumber(
    value: string,
    tag: string,
    closing: number,
    check: string,
  ): string {
    return [
      'if (at >= end) return null',
      `const fs_${tag} = at`,
      `let fn_${tag} = false`,
      `if (bytes[at] === 0x2d) { fn_${tag} = true; at += 1; if (at >= end) return null }`,
      `let fm_${tag} = 0`,
      `let fd_${tag} = 0`,
      `let ff_${tag} = 0`,
      `let fe_${tag} = false`,
      'if (bytes[at] === 48) {',
      'at += 1',
      '} else if (bytes[at] >= 49 && bytes[at] <= 57) {',
      `fm_${tag} = bytes[at] - 48`,
      `fd_${tag} = 1`,
      'at += 1',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) {',
      `if (fd_${tag} <= 15) fm_${tag} = fm_${tag} * 10 + (bytes[at] - 48)`,
      `fd_${tag} += 1`,
      'at += 1',
      '}',
      '} else return null',
      'if (at < end && bytes[at] === 0x2e) {',
      'at += 1',
      'if (at >= end || bytes[at] < 48 || bytes[at] > 57) return null',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) {',
      `if (fd_${tag} <= 15) fm_${tag} = fm_${tag} * 10 + (bytes[at] - 48)`,
      `fd_${tag} += 1`,
      `ff_${tag} += 1`,
      'at += 1',
      '}',
      '}',
      'if (at < end && (bytes[at] === 0x65 || bytes[at] === 0x45)) {',
      `fe_${tag} = true`,
      'at += 1',
      'if (at < end && (bytes[at] === 0x2b || bytes[at] === 0x2d)) at += 1',
      'if (at >= end || bytes[at] < 48 || bytes[at] > 57) return null',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '}',
      `if (at - fs_${tag} > 32 || at >= end || (bytes[at] !== 0x2c && bytes[at] !== ${String(closing)})) return null`,
      `if (!fe_${tag} && fd_${tag} <= 15 && ff_${tag} <= 15) {`,
      `const sv_${tag} = fn_${tag} ? (fm_${tag} === 0 ? -0 : -fm_${tag}) : fm_${tag}`,
      `${value} = ff_${tag} === 0 ? sv_${tag} : sv_${tag} / pow10[ff_${tag}]`,
      '} else {',
      `${value} = Number(runtimeBytes.latin1Slice(bytes, fs_${tag}, at))`,
      '}',
      check,
    ].join('\n')
  }
}
