import type { FieldType } from '../../../field/base/index.ts'
import { BigIntField } from '../../../field/bigint/index.ts'
import { BooleanField } from '../../../field/boolean/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { ChoiceField } from '../../../field/choice/index.ts'
import { DateField } from '../../../field/date/index.ts'
import { FlagsField } from '../../../field/flags/index.ts'
import { LiteralField } from '../../../field/literal/index.ts'
import { NumberField } from '../../../field/number/index.ts'
import { QuantizedField } from '../../../field/quantized/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import { MessagePackWriter } from '../../writer/index.ts'
import type { ShapePlan } from '../plan/index.ts'

/**
 * Generates scalar MessagePack write and key-check statements
 * @class
 */
export class ShapeWriters {
  /**
   * Statements validating and writing a scalar field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  public static emitScalar(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null {
    const fieldName = `f_${tag}`
    const bindField = (): void => {
      plan.bind(fieldName, field)
    }

    if (field instanceof NumberField && !field.whole) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      return [
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        'target[at++] = 0xcb',
        `sv.setFloat64(0, ${value}, false)`,
        'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
        'at += 8',
      ].join('\n')
    }

    if (field instanceof NumberField && field.whole) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      const check =
        field.kind === 'uint32'
          ? `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
          : field.kind === 'varint' || field.kind === 'varuint'
            ? `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
            : `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      return [
        `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        ShapeWriters.emitInt(field, value),
      ].join('\n')
    }

    if (field instanceof QuantizedField) {
      bindField()
      return [
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        'target[at++] = 0xcb',
        `sv.setFloat64(0, ${fieldName}.quantize(${value}), false)`,
        'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
        'at += 8',
      ].join('\n')
    }

    if (field instanceof BigIntField) {
      bindField()
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      return [
        `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        `if (${value} >= 0n) {`,
        'target[at++] = 0xcf',
        `sv.setBigUint64(0, ${value}, false)`,
        '} else {',
        'target[at++] = 0xd3',
        `sv.setBigInt64(0, ${value}, false)`,
        '}',
        'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
        'at += 8',
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      bindField()
      return [
        `if (typeof ${value} !== 'boolean') throw new Failure(${fieldName}.refusal(${value}) ?? 'Boolean is invalid')`,
        `target[at++] = ${value} ? 0xc3 : 0xc2`,
      ].join('\n')
    }

    if (field instanceof UuidField) {
      return [
        'target[at] = 0xc4',
        'target[at + 1] = 0x10',
        `if (typeof ${value} !== 'string' || !Uuid.writeBytes(${value}, target, at + 2)) throw new Failure('UUID is invalid')`,
        'at += 18',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      bindField()
      const maskVar = `fm_${tag}`
      return [
        `const ${maskVar} = ${fieldName}.pack(${value})`,
        `if (${maskVar} < 0) throw new Failure('Flags are invalid')`,
        ShapeWriters.emitUint(maskVar, field.validMask),
      ].join('\n')
    }

    if (field instanceof DateField) {
      bindField()
      const msVar = `dm_${tag}`
      return [
        `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
        `const ${msVar} = ${value}.getTime()`,
        `if (!Number.isFinite(${msVar}) || ${msVar} < ${String(field.minMs)} || ${msVar} > ${String(field.maxMs)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Date is out of range')`,
        ShapeWriters.emitWideInt(msVar),
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      bindField()
      return [
        `if (typeof ${value} !== 'string' || ${fieldName}.indexOf(${value}) < 0) throw new Failure('Choice is unknown')`,
        `at = Shape.writeString(target, at, ${value})`,
      ].join('\n')
    }

    if (field instanceof LiteralField) {
      const litVar = plan.bindConst('lv_', field.value)
      const litBytes = new MessagePackWriter().write(field.value).slice()
      return [
        `if (${value} !== ${litVar}) throw new Failure('Value is unexpected')`,
        ...ShapeWriters.emitCopy(litBytes, plan),
      ].join('\n')
    }

    if (field instanceof TextField) {
      bindField()
      const textChecks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) {
        textChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        textChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const lines = [
        `if (${textChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
      ]
      if (field.hasContentCheck) {
        lines.push(
          `const tc_${tag} = ${fieldName}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      lines.push(`at = Shape.writeString(target, at, ${value})`)
      return lines.join('\n')
    }

    if (field instanceof BytesField) {
      bindField()
      const byteChecks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) {
        byteChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        byteChecks.push(`${value}.length > ${String(field.max)}`)
      }

      return [
        `if (${byteChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bytes are invalid')`,
        `at = Shape.writeBytes(target, at, ${value})`,
      ].join('\n')
    }

    return null
  }

  /**
   * Statements validating a MessagePack map key before stringifying it, or null
   * @param field key field
   * @param value local variable holding the key
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  public static emitCheckMapKey(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null {
    const code = ShapeWriters.emitCheckMapKeyBody(field, value, tag, plan)
    if (code === null || field.rules.length === 0) return code

    const ruleParam = `rkf_${tag}`
    plan.bind(ruleParam, field)
    return `${code}\nconst rkr_${tag} = ${ruleParam}.breach(${value})\nif (rkr_${tag} !== null) throw new Failure(rkr_${tag})`
  }

  /**
   * Statements writing constant bytes into target at at, inlining short runs
   * @param bytes constant byte sequence
   * @param plan compilation state
   */
  public static emitCopy(bytes: Uint8Array, plan: ShapePlan): string[] {
    const length = bytes.length
    if (length === 0) return []

    if (length > 24) {
      const name = plan.bindConst('c', bytes)
      return [`target.set(${name}, at)`, `at += ${String(length)}`]
    }

    const lines: string[] = []
    for (let index = 0; index < length; index++) {
      lines.push(`target[at + ${String(index)}] = ${String(bytes[index] ?? 0)}`)
    }

    lines.push(`at += ${String(length)}`)
    return lines
  }

  /**
   * Statements writing a validated integer in smallest MessagePack form
   * @param field the number field
   * @param value local variable holding the integer
   */
  public static emitInt(field: NumberField, value: string): string {
    if (field.kind === 'varint' || field.kind === 'varuint') {
      return ShapeWriters.emitWideInt(value)
    }

    if (field.min >= 0) return ShapeWriters.emitUint(value, field.max)

    return [
      `if (${value} >= 0) {`,
      `if (${value} < 0x80) target[at++] = ${value}`,
      `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
      `else if (${value} < 0x10000) { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `else { target[at++] = 0xce; target[at++] = ${value} >>> 24; target[at++] = ${value} >>> 16; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `} else if (${value} >= -0x20) {`,
      `target[at++] = ${value} & 0xff`,
      `} else if (${value} >= -0x80) {`,
      `target[at++] = 0xd0; target[at++] = ${value} & 0xff`,
      `} else if (${value} >= -0x8000) {`,
      `target[at++] = 0xd1; target[at++] = (${value} >>> 8) & 0xff; target[at++] = ${value} & 0xff`,
      `} else {`,
      `target[at++] = 0xd2; target[at++] = (${value} >>> 24) & 0xff; target[at++] = (${value} >>> 16) & 0xff; target[at++] = (${value} >>> 8) & 0xff; target[at++] = ${value} & 0xff`,
      '}',
    ].join('\n')
  }

  /**
   * Statements writing a validated unsigned 32-bit integer in smallest MessagePack form
   * @param value local variable holding the unsigned integer
   * @param max upper bound on the value
   */
  public static emitUint(value: string, max: number): string {
    if (max < 0x80) return `target[at++] = ${value}`
    if (max < 0x100) {
      return [
        `if (${value} < 0x80) target[at++] = ${value}`,
        `else { target[at++] = 0xcc; target[at++] = ${value} }`,
      ].join('\n')
    }

    if (max < 0x10000) {
      return [
        `if (${value} < 0x80) target[at++] = ${value}`,
        `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
        `else { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      ].join('\n')
    }

    return [
      `if (${value} < 0x80) target[at++] = ${value}`,
      `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
      `else if (${value} < 0x10000) { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `else { target[at++] = 0xce; target[at++] = ${value} >>> 24; target[at++] = ${value} >>> 16; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
    ].join('\n')
  }

  /**
   * Statements writing a safe JS integer as 32-bit MessagePack int or float64
   * @param value local variable holding the integer
   */
  public static emitWideInt(value: string): string {
    return [
      `if (${value} < -0x80000000 || ${value} > 0xffffffff) {`,
      'target[at++] = 0xcb',
      `sv.setFloat64(0, ${value}, false)`,
      'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
      'at += 8',
      `} else if (${value} >= 0) {`,
      `if (${value} < 0x80) target[at++] = ${value}`,
      `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
      `else if (${value} < 0x10000) { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `else { target[at++] = 0xce; target[at++] = ${value} >>> 24; target[at++] = ${value} >>> 16; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `} else if (${value} >= -0x20) {`,
      `target[at++] = ${value} & 0xff`,
      `} else if (${value} >= -0x80) {`,
      `target[at++] = 0xd0; target[at++] = ${value} & 0xff`,
      `} else if (${value} >= -0x8000) {`,
      `target[at++] = 0xd1; target[at++] = (${value} >>> 8) & 0xff; target[at++] = ${value} & 0xff`,
      `} else {`,
      `target[at++] = 0xd2; target[at++] = (${value} >>> 24) & 0xff; target[at++] = (${value} >>> 16) & 0xff; target[at++] = (${value} >>> 8) & 0xff; target[at++] = ${value} & 0xff`,
      '}',
    ].join('\n')
  }

  /**
   * Unwrapped validation statements for a MessagePack map key, or null
   * @param field key field
   * @param value local variable holding the key
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static emitCheckMapKeyBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null {
    const fieldName = `f_${tag}`
    const bindField = (): void => {
      plan.bind(fieldName, field)
    }

    if (field instanceof NumberField && !field.whole) {
      bindField()
      return `if (typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`
    }

    if (field instanceof NumberField && field.whole) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      const check =
        field.kind === 'uint32'
          ? `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
          : field.kind === 'varint' || field.kind === 'varuint'
            ? `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
            : `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      return `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`
    }

    if (ChoiceField.is(field)) {
      bindField()
      return `if (typeof ${value} !== 'string' || ${fieldName}.indexOf(${value}) < 0) throw new Failure('Choice is unknown')`
    }

    if (field instanceof LiteralField) {
      const litVar = plan.bindConst('lv_', field.value)
      return `if (${value} !== ${litVar}) throw new Failure('Value is unexpected')`
    }

    if (field instanceof UuidField) {
      return `if (typeof ${value} !== 'string' || !Uuid.isValid(${value})) throw new Failure('UUID is invalid')`
    }

    if (field instanceof TextField) {
      bindField()
      const textChecks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) {
        textChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        textChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const lines = [
        `if (${textChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
      ]
      if (field.hasContentCheck) {
        lines.push(
          `const tc_${tag} = ${fieldName}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      return lines.join('\n')
    }

    return null
  }
}
