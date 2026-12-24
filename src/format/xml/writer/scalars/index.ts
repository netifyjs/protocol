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
import type { XmlWritePlan, XmlWriteState } from '../state/index.ts'

/**
 * Emits compiled XML byte-sizing and byte-writing plans for scalar and leaf fields
 * @class
 */
export class XmlWriteScalars {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Statements bounding and writing one scalar XML field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param state compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    state: XmlWriteState,
  ): XmlWritePlan | null {
    const fieldName = `f_${tag}`

    if (field instanceof NumberField) {
      state.bindWrite(fieldName, field)
      const check = XmlScanner.numberCheck(field, value)
      if (!field.whole) {
        return {
          fixed: 25,
          bound: [],
          write: [
            `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
            `const fs_${tag} = String(${value})`,
            `for (let fi_${tag} = 0; fi_${tag} < fs_${tag}.length; fi_${tag}++) target[at++] = fs_${tag}.charCodeAt(fi_${tag})`,
          ],
        }
      }

      const maxLen = Math.max(
        String(field.min).length,
        String(field.max).length,
      )
      const maxMagnitude = Math.max(Math.abs(field.min), Math.abs(field.max))
      const digits =
        field.min < 0
          ? [
              `let nu_${tag} = ${value}`,
              `if (nu_${tag} < 0) { target[at++] = 0x2d; nu_${tag} = -nu_${tag} }`,
              ...XmlWriteScalars.emitWriteUint(`nu_${tag}`, tag, maxMagnitude),
            ]
          : XmlWriteScalars.emitWriteUint(value, tag, maxMagnitude)
      return {
        fixed: maxLen,
        bound: [],
        write: [
          `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
          ...digits,
        ],
      }
    }

    if (field instanceof QuantizedField) {
      state.bindWrite(fieldName, field)
      const min = String(field.min)
      const max = String(field.max)
      const steps = String(field.steps)
      const step = String(field.precision)
      return {
        fixed: 25,
        bound: [],
        write: [
          `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
          `let qr_${tag} = Math.round((${value} - (${min})) / ${step})`,
          `qr_${tag} = qr_${tag} < 0 ? 0 : qr_${tag} > ${steps} ? ${steps} : qr_${tag}`,
          `let qv_${tag} = ${min} + qr_${tag} * ${step}`,
          `qv_${tag} = qv_${tag} < ${min} ? ${min} : qv_${tag} > ${max} ? ${max} : qv_${tag}`,
          `const fs_${tag} = String(qv_${tag})`,
          `for (let fi_${tag} = 0; fi_${tag} < fs_${tag}.length; fi_${tag}++) target[at++] = fs_${tag}.charCodeAt(fi_${tag})`,
        ],
      }
    }

    if (field instanceof LiteralField) {
      const text = XmlScanner.textEncoder.encode(
        XmlShape.escape(String(field.value)),
      )
      state.bindWrite(fieldName, field)
      return {
        fixed: text.length,
        bound: [],
        write: [
          `if (${value} !== ${fieldName}.value) throw new Failure(${fieldName}.refusal(${value}) ?? 'Value is unexpected')`,
          ...state.emitStaticLiteral(text),
        ],
      }
    }

    if (field instanceof BooleanField) {
      state.bindWrite(fieldName, field)
      return {
        fixed: 5,
        bound: [],
        write: [
          `if (typeof ${value} !== 'boolean') throw new Failure(${fieldName}.refusal(${value}) ?? 'Boolean is invalid')`,
          `if (${value}) { target[at] = 116; target[at + 1] = 114; target[at + 2] = 117; target[at + 3] = 101; at += 4 }`,
          `else { target[at] = 102; target[at + 1] = 97; target[at + 2] = 108; target[at + 3] = 115; target[at + 4] = 101; at += 5 }`,
        ],
      }
    }

    if (field instanceof TextField) {
      state.bindWrite(fieldName, field)
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const contentCheck = field.hasContentCheck
        ? [
            `const cc_${tag} = ${fieldName}.checkContent(${value})`,
            `if (cc_${tag} !== null) throw new Failure(cc_${tag})`,
          ]
        : []
      return {
        fixed: 0,
        bound: [
          `if (typeof ${value} !== 'string') return -1`,
          `${sizeVar} += 3 * ${value}.length`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
          ...contentCheck,
          `const sl_${tag} = ${value}.length`,
          `if (sl_${tag} > 0) {`,
          `if (sl_${tag} <= 64) {`,
          `const as_${tag} = at`,
          `let ac_${tag} = true`,
          `for (let i_${tag} = 0; i_${tag} < sl_${tag}; i_${tag}++) {`,
          `const c_${tag} = ${value}.charCodeAt(i_${tag})`,
          `if (c_${tag} === 0x26 || c_${tag} === 0x3c || c_${tag} === 0x3e) return -1`,
          `if (c_${tag} < 0x20 || c_${tag} >= 0x80) { ac_${tag} = false; at = as_${tag}; break }`,
          `target[at++] = c_${tag}`,
          '}',
          `if (!ac_${tag}) {`,
          `if (!plain.test(${value})) return -1`,
          `at += runtimeBytes.utf8Write(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '} else {',
          `if (!plain.test(${value})) return -1`,
          `at += runtimeBytes.utf8Write(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '}',
        ],
      }
    }

    if (field instanceof UuidField) {
      const uuidParam = `uf_${tag}`
      state.bindWrite(uuidParam, UuidField)
      return {
        fixed: 36,
        bound: [],
        write: [
          `if (typeof ${value} !== 'string' || !${uuidParam}.writeText(${value}, target, at)) throw new Failure('UUID is invalid')`,
          'at += 36',
        ],
      }
    }

    if (FlagsField.is(field)) {
      state.bindWrite(fieldName, field)
      let flagsFixed = 0
      const writeSteps: string[] = [
        `const fm_${tag} = ${fieldName}.pack(${value})`,
        `if (fm_${tag} < 0) throw new Failure('Flags are invalid')`,
      ]
      let pending = ''
      for (let index = 0; index < field.names.length; index++) {
        const name = field.names[index]
        if (name === undefined) return null

        const openBytes = XmlScanner.textEncoder.encode(`${pending}<${name}>`)
        const bit = String((1 << index) >>> 0)
        flagsFixed += openBytes.length + 5
        writeSteps.push(
          ...state.emitStaticLiteral(openBytes),
          `if ((fm_${tag} & ${bit}) !== 0) { target[at] = 116; target[at + 1] = 114; target[at + 2] = 117; target[at + 3] = 101; at += 4 }`,
          'else { target[at] = 102; target[at + 1] = 97; target[at + 2] = 108; target[at + 3] = 115; target[at + 4] = 101; at += 5 }',
        )
        pending = `</${name}>`
      }

      if (pending.length > 0) {
        const closeBytes = XmlScanner.textEncoder.encode(pending)
        flagsFixed += closeBytes.length
        writeSteps.push(...state.emitStaticLiteral(closeBytes))
      }

      return {
        fixed: flagsFixed,
        bound: [],
        write: writeSteps,
      }
    }

    if (field instanceof DateField) {
      const isoParam = `iso_${tag}`
      state.bindWrite(isoParam, IsoDate)
      return {
        fixed: 27,
        bound: [],
        write: [
          `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
          `const dm_${tag} = ${value}.getTime()`,
          `if (!Number.isFinite(dm_${tag})) throw new Failure('Date is invalid')`,
          `if (dm_${tag} < ${String(field.minMs)} || dm_${tag} > ${String(field.maxMs)}) throw new Failure('Date is out of range')`,
          `at = ${isoParam}.write(target, at, ${value})`,
        ],
      }
    }

    if (ChoiceField.is(field)) {
      let maxLength = 0
      const encodedChoices: readonly Uint8Array[] = field.names.map(
        (choice: string): Uint8Array => {
          const encoded = XmlScanner.textEncoder.encode(choice)
          if (encoded.length > maxLength) maxLength = encoded.length
          return encoded
        },
      )
      for (const choice of field.names) {
        if (!XmlShape.plain.test(choice)) return null
      }

      if (field.names.length <= 12) {
        const cases: string[] = [`switch (${value}) {`]
        for (let index = 0; index < field.names.length; index++) {
          const choice = field.names[index]
          const encoded = encodedChoices[index]
          if (choice === undefined || encoded === undefined) return null

          cases.push(
            `case ${Compiled.key(choice)}:`,
            ...state.emitStaticLiteral(encoded),
            'break',
          )
        }

        cases.push("default: throw new Failure('Choice is unknown')", '}')
        return {
          fixed: maxLength,
          bound: [],
          write: cases,
        }
      }

      const choiceBytes = new Map<string, Uint8Array>()
      for (let index = 0; index < field.names.length; index++) {
        const choice = field.names[index]
        const encoded = encodedChoices[index]
        if (choice === undefined || encoded === undefined) return null

        choiceBytes.set(choice, encoded)
      }

      const mapParam = `cb_${tag}`
      state.bindWrite(mapParam, choiceBytes)
      return {
        fixed: maxLength,
        bound: [],
        write: [
          `const ce_${tag} = typeof ${value} === 'string' ? ${mapParam}.get(${value}) : undefined`,
          `if (ce_${tag} === undefined) throw new Failure('Choice is unknown')`,
          `const cl_${tag} = ce_${tag}.length`,
          `if (cl_${tag} <= 24) { for (let ci_${tag} = 0; ci_${tag} < cl_${tag}; ci_${tag}++) target[at + ci_${tag}] = ce_${tag}[ci_${tag}] } else target.set(ce_${tag}, at)`,
          `at += cl_${tag}`,
        ],
      }
    }

    if (field instanceof BigIntField) {
      state.bindWrite(fieldName, field)
      const minParam = `bmin_${tag}`
      const maxParam = `bmax_${tag}`
      state.bindWrite(minParam, field.min)
      state.bindWrite(maxParam, field.max)
      return {
        fixed: 21,
        bound: [],
        write: [
          `if (typeof ${value} !== 'bigint' || ${value} < ${minParam} || ${value} > ${maxParam}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bigint is invalid')`,
          `const bs_${tag} = ${value}.toString()`,
          `for (let bi_${tag} = 0; bi_${tag} < bs_${tag}.length; bi_${tag}++) target[at++] = bs_${tag}.charCodeAt(bi_${tag})`,
        ],
      }
    }

    if (field instanceof BytesField) {
      state.bindWrite(fieldName, field)
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        fixed: 0,
        bound: [
          `if (!(${value} instanceof Uint8Array)) return -1`,
          `${sizeVar} += 4 * Math.ceil(${value}.length / 3)`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bytes are invalid')`,
          `const b64_${tag} = runtimeBytes.toBase64(${value})`,
          `if (b64_${tag}.length > 0) at += runtimeBytes.utf8Write(target, b64_${tag}, at, b64_${tag}.length)`,
        ],
      }
    }

    return null
  }

  /**
   * Statements writing an unsigned integer as ASCII digits into target at at
   * @param value local variable holding the integer
   * @param tag suffix for helper variables
   * @param max largest possible magnitude
   */
  private static emitWriteUint(
    value: string,
    tag: string,
    max: number = Number.MAX_SAFE_INTEGER,
  ): string[] {
    if (max < 10) return [`target[at++] = 48 + ${value}`]

    const two = `const q${tag} = (${value} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + (${value} - q${tag} * 10)`
    if (max < 100) {
      return [
        `if (${value} < 10) { target[at++] = 48 + ${value} }`,
        `else { ${two} }`,
      ]
    }

    const three = `const q${tag} = (${value} / 100) | 0; const r${tag} = ${value} - q${tag} * 100; const t${tag} = (r${tag} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + t${tag}; target[at++] = 48 + (r${tag} - t${tag} * 10)`
    if (max < 1000) {
      return [
        `if (${value} < 10) { target[at++] = 48 + ${value} }`,
        `else if (${value} < 100) { ${two} }`,
        `else { ${three} }`,
      ]
    }

    const four = `const q${tag} = (${value} / 100) | 0; const r${tag} = ${value} - q${tag} * 100; const a${tag} = (q${tag} / 10) | 0; const b${tag} = (r${tag} / 10) | 0; target[at++] = 48 + a${tag}; target[at++] = 48 + (q${tag} - a${tag} * 10); target[at++] = 48 + b${tag}; target[at++] = 48 + (r${tag} - b${tag} * 10)`
    if (max < 10000) {
      return [
        `if (${value} < 10) { target[at++] = 48 + ${value} }`,
        `else if (${value} < 100) { ${two} }`,
        `else if (${value} < 1000) { ${three} }`,
        `else { ${four} }`,
      ]
    }

    const divide =
      max <= 0xffffffff ? `(n${tag} / 10) >>> 0` : `Math.floor(n${tag} / 10)`
    return [
      `if (${value} < 10) { target[at++] = 48 + ${value} }`,
      `else if (${value} < 100) { ${two} }`,
      `else if (${value} < 1000) { ${three} }`,
      `else if (${value} < 10000) { ${four} }`,
      `else { let n${tag} = ${value}; const s${tag} = at; while (n${tag} >= 10) { const q${tag} = ${divide}; target[at++] = 48 + (n${tag} - q${tag} * 10); n${tag} = q${tag} } target[at++] = 48 + n${tag}; let lo${tag} = s${tag}; let hi${tag} = at - 1; while (lo${tag} < hi${tag}) { const tmp${tag} = target[lo${tag}]; target[lo${tag}++] = target[hi${tag}]; target[hi${tag}--] = tmp${tag} } }`,
    ]
  }
}
