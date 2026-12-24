import { EncoderError, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { Formatter } from '../formatter/index.ts'

/**
 * Inline check and JSON snippet for one field
 */
export type FieldSnippet = {
  /**
   * Validation statement
   */
  readonly check: string

  /**
   * JSON value expression
   */
  readonly emit: string
}

/**
 * Compiles direct JSON string formatters for flat primitive schemas
 * @class
 */
export class JsonFormatter {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a direct JSON string builder for schemas of primitive fields, or null
   * @param tag property naming the packet's type
   * @param name the packet's wire name
   * @param type the packet class
   * @param runtimeBytes runtime byte conversion helpers
   */
  public static compile<P>(
    tag: string,
    name: string,
    type: SchemaType<P>,
    runtimeBytes: RuntimeBytes,
  ): Formatter | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = [
      'schema',
      'Failure',
      'plainText',
      'runtimeBytes',
    ]
    const values: unknown[] = [
      schema,
      EncoderError,
      JsonWire.plainText,
      runtimeBytes,
    ]
    const checks: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []
    const parts: string[] = []
    let literal = `{${JSON.stringify(tag)}:${JSON.stringify(name)}`

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const compiled = JsonFormatter.inlineField(
        entry.field,
        valueName,
        fieldName,
      )
      if (compiled === null) return null

      parameters.push(fieldName)
      values.push(entry.field)
      checks.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
      checks.push(compiled.check)
      literal += `,${JSON.stringify(entry.name)}:`
      parts.push(JSON.stringify(literal))
      parts.push(compiled.emit)
      literal = ''
    }

    parts.push(JSON.stringify(`${literal}}`))

    return Compiled.build<Formatter>(
      parameters,
      values,
      [
        'return function format(packet) {',
        ...checks,
        `return ${parts.join(' + ')}`,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Inline check and JSON snippet for one primitive field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param owner bound variable holding the field
   */
  private static inlineField(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): FieldSnippet | null {
    const snippet = JsonFormatter.inlineFieldBody(field, value, owner)
    if (snippet === null || field.rules.length === 0) return snippet

    return {
      check: `${snippet.check}\nconst rr_${value} = ${owner}.breach(${value})\nif (rr_${value} !== null) throw new Failure(rr_${value})`,
      emit: snippet.emit,
    }
  }

  /**
   * Unwrapped inline check and JSON snippet for one primitive field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param owner bound variable holding the field
   */
  private static inlineFieldBody(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): FieldSnippet | null {
    if (field instanceof NumberField) {
      const min = String(field.min)
      const max = String(field.max)
      let test: string
      if (!field.whole) {
        test = `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
      } else if (field.kind === 'uint32') {
        test = `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      } else if (field.kind === 'varint' || field.kind === 'varuint') {
        test = `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
      } else {
        test = `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      }

      return {
        check: `if (${test}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        emit: value,
      }
    }

    if (field instanceof QuantizedField) {
      return {
        check: `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        emit: `${owner}.quantize(${value})`,
      }
    }

    if (field instanceof BooleanField) {
      return {
        check: `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')`,
        emit: `(${value} ? 'true' : 'false')`,
      }
    }

    if (field instanceof BigIntField) {
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      return {
        check: `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        emit: `('"' + ${value} + '"')`,
      }
    }

    if (field instanceof TextField) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const lengthCheck = `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`
      const contentCheck = field.hasContentCheck
        ? `\nconst cc_${value} = ${owner}.checkContent(${value})\nif (cc_${value} !== null) throw new Failure(cc_${value})`
        : ''
      return {
        check: `${lengthCheck}${contentCheck}`,
        emit: `(plainText.test(${value}) ? '"' + ${value} + '"' : JSON.stringify(${value}))`,
      }
    }

    if (field instanceof BytesField) {
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        check: `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')`,
        emit: `('"' + runtimeBytes.toBase64(${value}) + '"')`,
      }
    }

    return null
  }
}
