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
import type { JsonWriteContext } from '../context/index.ts'
import type { WritePlan } from '../plan/index.ts'

/**
 * Emits direct JSON byte sizer and writer plans for scalar and leaf fields
 * @class
 */
export class JsonWritePrimitives {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Statements writing a constant byte slice into target at at
   * @param chunk constant bytes
   * @param context compilation state
   */
  public static emitStaticLiteral(
    chunk: Uint8Array,
    context: JsonWriteContext,
  ): string[] {
    const chunkName = `c${String(context.nextChunk++)}`
    if (chunk.length > 24) {
      context.writeParameters.push(chunkName)
      context.writeValues.push(chunk)
    }

    return JsonWire.emitStaticBytes(chunk, chunkName)
  }

  /**
   * Bound and write plan for one scalar or leaf JSON field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param context compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    context: JsonWriteContext,
  ): WritePlan | null {
    const fieldName = `f_${tag}`
    const bindWriteField = (): void => {
      context.writeParameters.push(fieldName)
      context.writeValues.push(field)
    }

    if (field instanceof NumberField) {
      bindWriteField()
      const check = JsonWire.numberCheck(field, value)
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
              ...JsonWire.emitWriteUint(`nu_${tag}`, tag, maxMagnitude),
            ]
          : JsonWire.emitWriteUint(value, tag, maxMagnitude)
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
      bindWriteField()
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
      const text = JsonWire.encodeUtf8(JSON.stringify(field.value))
      bindWriteField()
      return {
        fixed: text.length,
        bound: [],
        write: [
          `if (${value} !== ${fieldName}.value) throw new Failure(${fieldName}.refusal(${value}) ?? 'Value is unexpected')`,
          ...JsonWritePrimitives.emitStaticLiteral(text, context),
        ],
      }
    }

    if (field instanceof BooleanField) {
      bindWriteField()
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
      bindWriteField()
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
        fixed: 2,
        bound: [
          `if (typeof ${value} !== 'string') return -1`,
          `${sizeVar} += 3 * ${value}.length`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
          ...contentCheck,
          'target[at++] = 0x22',
          `const sl_${tag} = ${value}.length`,
          `if (sl_${tag} > 0) {`,
          `if (sl_${tag} <= ${String(JsonWire.shortText)}) {`,
          `const as_${tag} = at`,
          `let ac_${tag} = true`,
          `for (let i_${tag} = 0; i_${tag} < sl_${tag}; i_${tag}++) {`,
          `const c_${tag} = ${value}.charCodeAt(i_${tag})`,
          `if (c_${tag} < 0x20 || c_${tag} === 0x22 || c_${tag} === 0x5c) return -1`,
          `if (c_${tag} >= 0x80) { ac_${tag} = false; at = as_${tag}; break }`,
          `target[at++] = c_${tag}`,
          '}',
          `if (!ac_${tag}) {`,
          `if (!plainText.test(${value})) return -1`,
          `at += runtimeBytes.utf8Write(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '} else {',
          `const js_${tag} = JSON.stringify(${value})`,
          `if (js_${tag}.length !== sl_${tag} + 2) return -1`,
          `at += runtimeBytes.utf8Write(target, js_${tag}, at - 1, 3 * sl_${tag} + 2) - 2`,
          '}',
          '}',
          'target[at++] = 0x22',
        ],
      }
    }

    if (field instanceof UuidField) {
      const uuidParam = `uf_${tag}`
      context.writeParameters.push(uuidParam)
      context.writeValues.push(UuidField)
      return {
        fixed: 38,
        bound: [],
        write: [
          'target[at] = 0x22',
          `if (typeof ${value} !== 'string' || !${uuidParam}.writeText(${value}, target, at + 1)) throw new Failure('UUID is invalid')`,
          'target[at + 37] = 0x22',
          'at += 38',
        ],
      }
    }

    if (FlagsField.is(field)) {
      bindWriteField()
      return JsonWritePrimitives.emitFlags(
        field,
        value,
        tag,
        fieldName,
        context,
      )
    }

    if (field instanceof DateField) {
      const isoParam = `iso_${tag}`
      context.writeParameters.push(isoParam)
      context.writeValues.push(IsoDate)
      return {
        fixed: 29,
        bound: [],
        write: [
          `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
          `const dm_${tag} = ${value}.getTime()`,
          `if (!Number.isFinite(dm_${tag})) throw new Failure('Date is invalid')`,
          `if (dm_${tag} < ${String(field.minMs)} || dm_${tag} > ${String(field.maxMs)}) throw new Failure('Date is out of range')`,
          'target[at++] = 0x22',
          `at = ${isoParam}.write(target, at, ${value})`,
          'target[at++] = 0x22',
        ],
      }
    }

    if (ChoiceField.is(field)) {
      let maxLength = 0
      const encodedChoices: readonly Uint8Array[] = field.names.map(
        (choice: string): Uint8Array => {
          const encoded = JsonWire.encodeUtf8(JSON.stringify(choice))
          if (encoded.length > maxLength) maxLength = encoded.length
          return encoded
        },
      )
      for (const choice of field.names) {
        if (!JsonWire.plainText.test(choice)) return null
      }

      if (field.names.length <= 12) {
        const cases: string[] = [`switch (${value}) {`]
        for (let index = 0; index < field.names.length; index++) {
          const choice = field.names[index]
          const encoded = encodedChoices[index]
          if (choice === undefined || encoded === undefined) return null

          cases.push(
            `case ${Compiled.key(choice)}:`,
            ...JsonWritePrimitives.emitStaticLiteral(encoded, context),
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
      context.writeParameters.push(mapParam)
      context.writeValues.push(choiceBytes)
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
      bindWriteField()
      const minParam = `bmin_${tag}`
      const maxParam = `bmax_${tag}`
      context.writeParameters.push(minParam, maxParam)
      context.writeValues.push(field.min, field.max)
      return {
        fixed: 23,
        bound: [],
        write: [
          `if (typeof ${value} !== 'bigint' || ${value} < ${minParam} || ${value} > ${maxParam}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bigint is invalid')`,
          'target[at++] = 0x22',
          `const bs_${tag} = ${value}.toString()`,
          `for (let bi_${tag} = 0; bi_${tag} < bs_${tag}.length; bi_${tag}++) target[at++] = bs_${tag}.charCodeAt(bi_${tag})`,
          'target[at++] = 0x22',
        ],
      }
    }

    if (field instanceof BytesField) {
      bindWriteField()
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        fixed: 2,
        bound: [
          `if (!(${value} instanceof Uint8Array)) return -1`,
          `${sizeVar} += 4 * Math.ceil(${value}.length / 3)`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bytes are invalid')`,
          'target[at++] = 0x22',
          `const b64_${tag} = runtimeBytes.toBase64(${value})`,
          `if (b64_${tag}.length > 0) at += runtimeBytes.utf8Write(target, b64_${tag}, at, b64_${tag}.length)`,
          'target[at++] = 0x22',
        ],
      }
    }

    return null
  }

  /**
   * Bound and write plan for a flags object field, or null
   * @param field the flags field
   * @param value local variable holding the flags object
   * @param tag suffix for helper variables
   * @param fieldName bound parameter name holding the field
   * @param context compilation state
   */
  private static emitFlags(
    field: FlagsField<string>,
    value: string,
    tag: string,
    fieldName: string,
    context: JsonWriteContext,
  ): WritePlan | null {
    let flagsFixed = 2
    const writeSteps: string[] = [
      `const fm_${tag} = ${fieldName}.pack(${value})`,
      `if (fm_${tag} < 0) throw new Failure('Flags are invalid')`,
      'target[at++] = 0x7b',
    ]
    for (let index = 0; index < field.names.length; index++) {
      const name = field.names[index]
      if (name === undefined) return null

      const keyBytes = JsonWire.encodeUtf8(
        `${index === 0 ? '' : ','}${JSON.stringify(name)}:`,
      )
      const bit = String((1 << index) >>> 0)
      flagsFixed += keyBytes.length + 5
      writeSteps.push(
        ...JsonWritePrimitives.emitStaticLiteral(keyBytes, context),
        `if ((fm_${tag} & ${bit}) !== 0) { target[at] = 116; target[at + 1] = 114; target[at + 2] = 117; target[at + 3] = 101; at += 4 }`,
        'else { target[at] = 102; target[at + 1] = 97; target[at + 2] = 108; target[at + 3] = 115; target[at + 4] = 101; at += 5 }',
      )
    }

    writeSteps.push('target[at++] = 0x7d')
    return {
      fixed: flagsFixed,
      bound: [],
      write: writeSteps,
    }
  }
}
