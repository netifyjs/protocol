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
import { XmlShape } from '../../shape/index.ts'
import { XmlScanner } from '../../scanner/index.ts'
import type { XmlReadState } from '../state/index.ts'

/**
 * Emits compiled XML byte-reading statements for scalar and leaf fields
 * @class
 */
export class XmlReadScalars {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Statements reading one scalar XML field's inner content, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string | null {
    if (field instanceof NumberField) {
      return field.whole
        ? XmlReadScalars.emitReadInteger(field, value, tag)
        : XmlReadScalars.emitReadFloat(field, value, tag)
    }

    if (field instanceof QuantizedField) {
      const min = String(field.min)
      const max = String(field.max)
      const steps = String(field.steps)
      const step = String(field.precision)
      return [
        XmlReadScalars.emitReadAnyFloat(value, tag),
        `let qr_${tag} = Math.round((${value} - (${min})) / ${step})`,
        `qr_${tag} = qr_${tag} < 0 ? 0 : qr_${tag} > ${steps} ? ${steps} : qr_${tag}`,
        `const qv_${tag} = ${min} + qr_${tag} * ${step}`,
        `${value} = qv_${tag} < ${min} ? ${min} : qv_${tag} > ${max} ? ${max} : qv_${tag}`,
      ].join('\n')
    }

    if (field instanceof LiteralField) {
      const literal = `lv_${tag}`
      state.bind(literal, field.value)
      return [
        XmlReadScalars.emitByteMatch(
          XmlScanner.textEncoder.encode(XmlShape.escape(String(field.value))),
        ),
        `${value} = ${literal}`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        `if (at < end && bytes[at] === 49) { ${value} = true; at += 1 }`,
        `else if (at < end && bytes[at] === 48) { ${value} = false; at += 1 }`,
        `else if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { ${value} = true; at += 4 }`,
        `else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { ${value} = false; at += 5 }`,
        'else return null',
      ].join('\n')
    }

    if (field instanceof TextField) {
      if (!field.hasContentCheck) {
        return XmlReadScalars.emitReadText(field, value, tag)
      }

      const textParam = `tf_${tag}`
      state.bind(textParam, field)
      return [
        XmlReadScalars.emitReadText(field, value, tag),
        `if (${textParam}.checkContent(${value}) !== null) return null`,
      ].join('\n')
    }

    if (field instanceof UuidField) {
      const uuidParam = `uf_${tag}`
      state.bind(uuidParam, UuidField)
      return [
        'if (at + 36 >= end || bytes[at + 36] !== 0x3c) return null',
        `const uc_${tag} = ${uuidParam}.checkTextBytes(bytes, at)`,
        `if (uc_${tag} < 0) return null`,
        `const us_${tag} = runtimeBytes.latin1Slice(bytes, at, at + 36)`,
        `${value} = uc_${tag} === 0 ? us_${tag} : us_${tag}.toLowerCase()`,
        'at += 36',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      const steps: string[] = [
        `if (depth >= ${String(XmlScanner.deepest)}) return null`,
        `let fm_${tag} = 0`,
      ]
      const props: string[] = []
      let pending = ''
      for (let index = 0; index < field.names.length; index++) {
        const name = field.names[index]
        if (name === undefined) return null

        const openBytes = XmlScanner.textEncoder.encode(`${pending}<${name}>`)
        const bit = String((1 << index) >>> 0)
        props.push(`${Compiled.key(name)}: ((fm_${tag} & ${bit}) !== 0)`)
        steps.push(
          XmlReadScalars.emitByteMatch(openBytes),
          `if (at < end && bytes[at] === 49) { fm_${tag} = (fm_${tag} | ${bit}) >>> 0; at += 1 }`,
          'else if (at < end && bytes[at] === 48) { at += 1 }',
          `else if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { fm_${tag} = (fm_${tag} | ${bit}) >>> 0; at += 4 }`,
          'else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { at += 5 }',
          'else return null',
        )
        pending = `</${name}>`
      }

      if (pending.length > 0) {
        steps.push(
          XmlReadScalars.emitByteMatch(XmlScanner.textEncoder.encode(pending)),
        )
      }

      steps.push(`${value} = { ${props.join(', ')} }`)
      return steps.join('\n')
    }

    if (field instanceof DateField) {
      const dateParam = `df_${tag}`
      const isoParam = `iso_${tag}`
      state.bind(dateParam, DateField)
      state.bind(isoParam, IsoDate)
      return [
        `let dm_${tag} = at + ${String(IsoDate.length)} < end && bytes[at + ${String(IsoDate.length)}] === 0x3c ? ${isoParam}.read(bytes, at) : NaN`,
        `if (!Number.isNaN(dm_${tag})) {`,
        `${value} = new Date(dm_${tag})`,
        `at += ${String(IsoDate.length)}`,
        '} else {',
        `const ds_${tag} = at`,
        'while (at < end) {',
        `const db_${tag} = bytes[at]`,
        `if (db_${tag} === 0x3c) break`,
        `if (db_${tag} < 0x20 || db_${tag} > 0x7f) return null`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const dl_${tag} = at - ds_${tag}`,
        `if (dl_${tag} < 20 || dl_${tag} > 27) return null`,
        `${value} = ${dateParam}.parseIso(runtimeBytes.latin1Slice(bytes, ds_${tag}, at))`,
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
            XmlShape.plain.test(choice) && choice.length <= 32,
        )
      ) {
        const branches = field.names.map(
          (choice: string, index: number): string => {
            const encoded = XmlScanner.textEncoder.encode(choice)
            const checks = [`at + ${String(encoded.length)} < end`]
            for (let byteIndex = 0; byteIndex < encoded.length; byteIndex++) {
              checks.push(
                `bytes[at + ${String(byteIndex)}] === ${String(encoded[byteIndex] ?? 0)}`,
              )
            }

            checks.push(`bytes[at + ${String(encoded.length)}] === 0x3c`)
            const prefix = index === 0 ? 'if' : 'else if'
            return `${prefix} (${checks.join(' && ')}) { ${value} = ${Compiled.key(choice)}; at += ${String(encoded.length)} }`
          },
        )
        return [...branches, 'else return null'].join('\n')
      }

      const choiceParam = `ch_${tag}`
      state.bind(choiceParam, field)
      return [
        `const cs_${tag} = at`,
        `let chh_${tag} = 0`,
        'while (at < end) {',
        `const cb_${tag} = bytes[at]`,
        `if (cb_${tag} === 0x3c) break`,
        `if (cb_${tag} === 0x26 || cb_${tag} === 0x3e || cb_${tag} < 0x20 || cb_${tag} === 0xef) return null`,
        `chh_${tag} |= cb_${tag}`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const cl_${tag} = at - cs_${tag}`,
        Runtime.isBun
          ? `${value} = cl_${tag} === 0 ? '' : (chh_${tag} & 0x80) === 0 ? runtimeBytes.latin1Slice(bytes, cs_${tag}, at) : runtimeBytes.utf8Slice(bytes, cs_${tag}, at)`
          : `${value} = cl_${tag} === 0 ? '' : (chh_${tag} & 0x80) === 0 ? (cl_${tag} <= 24 ? Scanner.readAscii(bytes, cs_${tag}, cl_${tag}) : runtimeBytes.latin1Slice(bytes, cs_${tag}, at)) : runtimeBytes.utf8Slice(bytes, cs_${tag}, at)`,
        `if (${choiceParam}.indexOf(${value}) < 0) return null`,
      ].join('\n')
    }

    if (field instanceof BigIntField) {
      const minParam = `bmin_${tag}`
      const maxParam = `bmax_${tag}`
      state.bind(minParam, field.min)
      state.bind(maxParam, field.max)
      return [
        `const bs_${tag} = at`,
        'if (at < end && bytes[at] === 0x2d) at += 1',
        'if (at >= end) return null',
        'if (bytes[at] === 48) { at += 1 }',
        'else if (bytes[at] >= 49 && bytes[at] <= 57) { at += 1; while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1 }',
        'else return null',
        'if (at >= end || bytes[at] !== 0x3c) return null',
        `if (at - bs_${tag} > 21) return null`,
        `${value} = BigInt(runtimeBytes.latin1Slice(bytes, bs_${tag}, at))`,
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
        `const ys_${tag} = at`,
        'at = Scanner.findByte(bytes, 0x3c, at, end)',
        'if (at < 0) return null',
        `if (at - ys_${tag} > ${String(longest)}) return null`,
        `try { ${value} = runtimeBytes.fromBase64(runtimeBytes.latin1Slice(bytes, ys_${tag}, at)) } catch { return null }`,
        `const yp_${tag} = bytes[at - 1] !== 0x3d ? 0 : bytes[at - 2] !== 0x3d ? 1 : 2`,
        `if (${value}.length !== Math.floor(((at - ys_${tag} - yp_${tag}) * 3) / 4)) {`,
        `for (let yi_${tag} = ys_${tag}; yi_${tag} < at; yi_${tag}++) if (bytes[yi_${tag}] < 0x20) return null`,
        '}',
        minCheck,
        maxCheck,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    return null
  }

  /**
   * Boolean expression checking the next bytes match a constant tag
   * @param expected bytes to match
   */
  public static emitByteCondition(expected: Uint8Array): string {
    const length = expected.length
    const checks: string[] = [`at + ${String(length)} <= end`]
    for (let index = 0; index < length; index++) {
      checks.push(
        `bytes[at + ${String(index)}] === ${String(expected[index] ?? 0)}`,
      )
    }

    return checks.join(' && ')
  }

  /**
   * Statements checking the next bytes match a constant tag
   * @param expected bytes to match
   */
  public static emitByteMatch(expected: Uint8Array): string {
    const length = expected.length
    const checks: string[] = [`at + ${String(length)} > end`]
    for (let index = 0; index < length; index++) {
      checks.push(
        `bytes[at + ${String(index)}] !== ${String(expected[index] ?? 0)}`,
      )
    }

    return `if (${checks.join(' || ')}) return null\nat += ${String(length)}`
  }

  /**
   * Statements reading an ASCII integer off XML bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadInteger(
    field: NumberField,
    value: string,
    tag: string,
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
        ? `if (s${tag} || at >= end || bytes[at] !== 0x3c) return null`
        : 'if (at >= end || bytes[at] !== 0x3c) return null',
      '} else {',
      `let c${tag} = 1`,
      'while (at < end) {',
      `const n${tag} = bytes[at]`,
      `if (n${tag} === 0x3c) break`,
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
   * Statements reading a floating-point number off XML bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadFloat(
    field: NumberField,
    value: string,
    tag: string,
  ): string {
    const guard =
      !field.narrowed && field.kind === 'float64'
        ? `if (!Number.isFinite(${value})) return null`
        : `if (!Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}) return null`
    return [...XmlReadScalars.emitScanFloat(value, tag), guard].join('\n')
  }

  /**
   * Statements reading any finite floating-point number off XML bytes
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadAnyFloat(value: string, tag: string): string {
    return [
      ...XmlReadScalars.emitScanFloat(value, tag),
      `if (!Number.isFinite(${value})) return null`,
    ].join('\n')
  }

  /**
   * Statements scanning a JSON-grammar decimal number off XML bytes
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitScanFloat(value: string, tag: string): string[] {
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
      `if (at - fs_${tag} > 32 || at >= end || bytes[at] !== 0x3c) return null`,
      `if (!fe_${tag} && fd_${tag} <= 15 && ff_${tag} <= 15) {`,
      `const sv_${tag} = fn_${tag} ? (fm_${tag} === 0 ? -0 : -fm_${tag}) : fm_${tag}`,
      `${value} = ff_${tag} === 0 ? sv_${tag} : sv_${tag} / pow10[ff_${tag}]`,
      '} else {',
      `${value} = Number(runtimeBytes.latin1Slice(bytes, fs_${tag}, at))`,
      '}',
    ]
  }

  /**
   * Statements reading unescaped XML element text off bytes into an existing variable
   * @param field the text field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  public static emitReadText(
    field: TextField,
    value: string,
    tag: string,
  ): string {
    const checks: string[] = []
    if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
    if (field.max !== null) {
      checks.push(`${value}.length > ${String(field.max)}`)
    }

    const slice = Runtime.isBun
      ? `runtimeBytes.latin1Slice(bytes, s${tag}, at)`
      : `(l${tag} <= 24 ? Scanner.readAscii(bytes, s${tag}, l${tag}) : runtimeBytes.latin1Slice(bytes, s${tag}, at))`

    const read = `${value} = l${tag} === 0 ? '' : (h${tag} & 0x80) === 0 ? ${slice} : runtimeBytes.utf8Slice(bytes, s${tag}, at)`

    if (!Runtime.isBun) {
      return [
        `const s${tag} = at`,
        `let h${tag} = 0`,
        'while (at < end) {',
        `const b${tag} = bytes[at]`,
        `if (b${tag} === 0x3c) break`,
        `if (b${tag} === 0x26 || b${tag} === 0x3e || b${tag} < 0x20 || b${tag} === 0xef) return null`,
        `h${tag} |= b${tag}`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const l${tag} = at - s${tag}`,
        read,
        ...(checks.length === 0
          ? []
          : [`if (${checks.join(' || ')}) return null`]),
      ].join('\n')
    }

    return [
      `const s${tag} = at`,
      `let h${tag} = 0`,
      `const m${tag} = at + ${String(XmlScanner.scannedText)}`,
      `while (at < end && at < m${tag}) {`,
      `const b${tag} = bytes[at]`,
      `if (b${tag} === 0x3c) break`,
      `if (b${tag} === 0x26 || b${tag} === 0x3e || b${tag} < 0x20 || b${tag} === 0xef) return null`,
      `h${tag} |= b${tag}`,
      'at += 1',
      '}',
      `if (at === m${tag}) {`,
      'at = Scanner.findByte(bytes, 0x3c, at, end)',
      'if (at < 0) return null',
      `${value} = runtimeBytes.utf8Slice(bytes, s${tag}, at)`,
      `if (Scanner.special.test(${value})) return null`,
      '} else {',
      'if (at >= end) return null',
      `const l${tag} = at - s${tag}`,
      read,
      '}',
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
    ].join('\n')
  }
}
