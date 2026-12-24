import { EncoderError, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { XmlShape } from '../../shape/index.ts'
import { XmlScanner } from '../../scanner/index.ts'
import type { XmlFormatter } from '../formatter/index.ts'

/**
 * Inline check and XML snippet for one field
 */
export type XmlFieldSnippet = {
  /**
   * Validation statement
   */
  readonly check: string

  /**
   * XML content expression
   */
  readonly emit: string
}

/**
 * Compiles direct XML formatters for schemas of primitive fields
 * @class
 */
export class XmlElementWriter {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a direct XML formatter for schemas of primitive fields, or null
   * @param name root element name
   * @param type the packet class
   */
  public static compile<P>(
    name: string,
    type: SchemaType<P>,
  ): XmlFormatter | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = [
      'schema',
      'Failure',
      'Xml',
      'plain',
      'runtimeBytes',
    ]
    const values: unknown[] = [
      schema,
      EncoderError,
      XmlShape,
      XmlShape.plain,
      XmlElementWriter.runtimeBytes,
    ]
    const checks: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []
    const parts: string[] = []
    let literal = `<${name}>`

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const snippet = XmlElementWriter.inlineFormat(
        entry.field,
        valueName,
        fieldName,
      )
      if (snippet === null) return null

      parameters.push(fieldName)
      values.push(entry.field)
      checks.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
      checks.push(snippet.check)
      literal += `<${entry.name}>`
      parts.push(JSON.stringify(literal))
      parts.push(snippet.emit)
      literal = `</${entry.name}>`
    }

    parts.push(JSON.stringify(`${literal}</${name}>`))

    return Compiled.build<XmlFormatter>(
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
   * Inline check and XML content snippet for one primitive field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param owner bound variable holding the field
   */
  private static inlineFormat(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): XmlFieldSnippet | null {
    if (field.rules.length > 0) return null
    if (field instanceof NumberField) {
      const test = XmlScanner.numberCheck(field, value)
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
        emit: value,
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
        emit: `(plain.test(${value}) ? ${value} : Xml.escape(${value}))`,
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
        emit: `runtimeBytes.toBase64(${value})`,
      }
    }

    return null
  }
}
