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
      return [
        `if (${ShapeWriters.emitNumberCheck(field, value)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        'target[at++] = 0xcb',
        ShapeBytes.emitWriteWord64('f64', value, tag),
      ].join('\n')
    }

    if (field instanceof NumberField && field.whole) {
      bindField()
      return [
        `if (${ShapeWriters.emitNumberCheck(field, value)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        ShapeWriters.emitInt(field, value, tag),
      ].join('\n')
    }

    if (field instanceof QuantizedField) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      const steps = String(field.steps)
      const step = String(field.precision)
      return [
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        `let qr_${tag} = Math.round((${value} - (${min})) / ${step})`,
        `qr_${tag} = qr_${tag} < 0 ? 0 : qr_${tag} > ${steps} ? ${steps} : qr_${tag}`,
        `let qv_${tag} = ${min} + qr_${tag} * ${step}`,
        `qv_${tag} = qv_${tag} < ${min} ? ${min} : qv_${tag} > ${max} ? ${max} : qv_${tag}`,
        'target[at++] = 0xcb',
        ShapeBytes.emitWriteWord64('f64', `qv_${tag}`, tag),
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
        ShapeBytes.emitWriteWord64('u64', value, `${tag}_u`),
        '} else {',
        'target[at++] = 0xd3',
        ShapeBytes.emitWriteWord64('i64', value, `${tag}_i`),
        '}',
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
        ShapeWriters.emitWideInt(msVar, tag),
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      const writer = new MessagePackWriter()
      if (field.names.length <= 12) {
        const cases: string[] = [`switch (${value}) {`]
        for (const name of field.names) {
          const encoded = writer.write(name).slice()
          cases.push(
            `case ${Compiled.key(name)}:`,
            ...ShapeWriters.emitCopy(encoded, plan),
            'break',
          )
        }

        cases.push("default: throw new Failure('Choice is unknown')", '}')
        return cases.join('\n')
      }

      const choiceBytes = new Map<string, Uint8Array>()
      for (const name of field.names) {
        choiceBytes.set(name, writer.write(name).slice())
      }

      const mapParam = plan.bindConst('cb_', choiceBytes)
      return [
        `const ce_${tag} = typeof ${value} === 'string' ? ${mapParam}.get(${value}) : undefined`,
        `if (ce_${tag} === undefined) throw new Failure('Choice is unknown')`,
        `const cl_${tag} = ce_${tag}.length`,
        `if (cl_${tag} <= 24) { for (let ci_${tag} = 0; ci_${tag} < cl_${tag}; ci_${tag}++) target[at + ci_${tag}] = ce_${tag}[ci_${tag}] } else target.set(ce_${tag}, at)`,
        `at += cl_${tag}`,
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
   * Whether a field can be written as a map key
   * @param field what the keys hold
   */
  public static keyed(field: FieldType<unknown>): boolean {
    return (
      field instanceof NumberField ||
      field instanceof LiteralField ||
      field instanceof UuidField ||
      field instanceof TextField ||
      ChoiceField.is(field)
    )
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
  ): string {
    const code = ShapeWriters.emitCheckMapKeyBody(field, value, tag, plan)
    if (code === null) return ''
    if (field.rules.length === 0) return code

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
   * @param tag suffix for helper variables
   */
  public static emitInt(
    field: NumberField,
    value: string,
    tag: string,
  ): string {
    if (field.kind === 'varint' || field.kind === 'varuint') {
      return ShapeWriters.emitWideInt(value, tag)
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
   * @param tag suffix for helper variables
   */
  public static emitWideInt(value: string, tag: string): string {
    return [
      `if (${value} < -0x80000000 || ${value} > 0xffffffff) {`,
      'target[at++] = 0xcb',
      ShapeBytes.emitWriteWord64('f64', value, `${tag}_w`),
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

    if (field instanceof NumberField) {
      bindField()
      return `if (${ShapeWriters.emitNumberCheck(field, value)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`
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

  /**
   * Condition failing if a value does not satisfy a number field
   * @param field the number field
   * @param value local variable holding the value
   */
  private static emitNumberCheck(field: NumberField, value: string): string {
    const min = String(field.min)
    const max = String(field.max)
    if (!field.whole) {
      if (!field.narrowed && field.kind === 'float64') {
        return `typeof ${value} !== 'number' || !Number.isFinite(${value})`
      }

      return `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    if (!field.narrowed) {
      if (field.kind === 'uint8') {
        return `typeof ${value} !== 'number' || (${value} & 0xff) !== ${value}`
      }

      if (field.kind === 'int8') {
        return `typeof ${value} !== 'number' || ((${value} << 24) >> 24) !== ${value}`
      }

      if (field.kind === 'uint16') {
        return `typeof ${value} !== 'number' || (${value} & 0xffff) !== ${value}`
      }

      if (field.kind === 'int16') {
        return `typeof ${value} !== 'number' || ((${value} << 16) >> 16) !== ${value}`
      }

      if (field.kind === 'int32') {
        return `typeof ${value} !== 'number' || (${value} | 0) !== ${value}`
      }

      if (field.kind === 'uint32') {
        return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value}`
      }

      if (field.kind === 'varint') {
        return `typeof ${value} !== 'number' || !Number.isSafeInteger(${value})`
      }

      return `typeof ${value} !== 'number' || !Number.isSafeInteger(${value}) || ${value} < 0`
    }

    if (field.kind === 'uint32') {
      return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'varint' || field.kind === 'varuint') {
      return `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    return `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
  }
}
