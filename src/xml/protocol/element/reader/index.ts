import { DecoderError } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { XmlShape } from '../../../shape/index.ts'
import { XmlScanner } from '../../scanner/index.ts'
import type { XmlParser } from '../parser/index.ts'

/**
 * Compiles fused XML element parsers for schemas of primitive fields
 * @class
 */
export class XmlElementReader {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a fused XML element parser for schemas of primitive fields, or null
   * @param type the packet class
   */
  public static compile<P>(type: SchemaType<P>): XmlParser | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = ['type', 'schema', 'Failure', 'Xml', 'decimal']
    const values: unknown[] = [
      type,
      schema,
      DecoderError,
      XmlShape,
      XmlScanner.decimal,
    ]
    const steps: string[] = []
    const fields: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const key = Compiled.key(entry.name)
      const rawName = `a${String(index)}`
      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const parse = XmlElementReader.inlineParse(
        entry.field,
        rawName,
        valueName,
        fieldName,
      )
      if (parse === null) return null

      parameters.push(fieldName)
      values.push(entry.field)

      const take =
        entry.name in Object.prototype
          ? `Object.hasOwn(root, ${key}) ? root[${key}] : undefined`
          : `root[${key}]`
      steps.push(
        `const ${rawName} = ${take}`,
        `if (${rawName} === undefined) Xml.rejectMissing(root)`,
        `if (typeof ${rawName} !== 'string') {`,
        `if (Array.isArray(${rawName})) throw new Failure('Field is repeated')`,
        `Xml.text(${rawName})`,
        '}',
        parse,
      )
      fields.push(`${key}: ${valueName}`)
    }

    const emptyBranch =
      entries.length === 0
        ? [
            "if (root.trim().length > 0) throw new Failure('Text is unexpected')",
            'const packet = type.from({})',
            ...(schema.rules.length > 0
              ? [
                  'const reason = schema.breach(packet)',
                  'if (reason !== null) throw new Failure(reason)',
                ]
              : []),
            'return packet',
          ]
        : [
            "if (root.trim().length > 0) throw new Failure('Text is unexpected')",
            "throw new Failure('Field is missing')",
          ]

    return Compiled.build<XmlParser>(
      parameters,
      values,
      [
        'return function parse(root) {',
        "if (typeof root === 'string') {",
        ...emptyBranch,
        '}',
        ...steps,
        'let total = 0',
        'for (const ignored in root) total += 1',
        `if (total !== ${String(entries.length)}) Xml.rejectExtra(root)`,
        `const packet = type.from({ ${fields.join(', ')} })`,
        ...(schema.rules.length > 0
          ? [
              'const reason = schema.breach(packet)',
              'if (reason !== null) throw new Failure(reason)',
            ]
          : []),
        'return packet',
        '}',
      ].join('\n'),
    )
  }

  /**
   * Inline parse statements for one primitive field, or null
   * @param field what it holds
   * @param raw local variable holding the element text
   * @param value local variable to receive the parsed value
   * @param owner bound variable holding the field
   */
  private static inlineParse(
    field: FieldType<unknown>,
    raw: string,
    value: string,
    owner: string,
  ): string | null {
    if (field.rules.length > 0) return null
    if (field instanceof TextField) {
      const checks: string[] = []
      if (field.min > 0) checks.push(`${raw}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${raw}.length > ${String(field.max)}`)
      }

      const lines: string[] = []
      if (checks.length > 0) {
        lines.push(
          `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${raw}) ?? 'Text is invalid')`,
        )
      }

      if (field.hasContentCheck) {
        lines.push(
          `const cc_${value} = ${owner}.checkContent(${raw})`,
          `if (cc_${value} !== null) throw new Failure(cc_${value})`,
        )
      }

      lines.push(`const ${value} = ${raw}`)
      return lines.join('\n')
    }

    if (field instanceof NumberField) {
      if (field.whole && field.min >= 0) {
        return [
          `let ${value} = Xml.unsigned(${raw})`,
          `if (Number.isNaN(${value})) {`,
          `if (!decimal.test(${raw})) throw new Failure(${owner}.refusal(${raw}) ?? 'Number is invalid')`,
          `${value} = Number(${raw})`,
          '}',
          `if (${XmlScanner.numberCheck(field, value)}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        ].join('\n')
      }

      return [
        `if (!decimal.test(${raw})) throw new Failure(${owner}.refusal(${raw}) ?? 'Number is invalid')`,
        `const ${value} = Number(${raw})`,
        `if (${XmlScanner.numberCheck(field, value)}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
      ].join('\n')
    }

    if (field instanceof QuantizedField) {
      return [
        `if (!decimal.test(${raw})) throw new Failure(${owner}.refusal(${raw}) ?? 'Number is invalid')`,
        `const qn_${value} = Number(${raw})`,
        `if (!Number.isFinite(qn_${value})) throw new Failure(${owner}.refusal(qn_${value}) ?? 'Number is not finite')`,
        `const ${value} = ${owner}.quantize(qn_${value})`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        `let ${value}`,
        `if (${raw} === 'true' || ${raw} === '1') ${value} = true`,
        `else if (${raw} === 'false' || ${raw} === '0') ${value} = false`,
        `else throw new Failure(${owner}.refusal(${raw}) ?? 'Boolean is invalid')`,
      ].join('\n')
    }

    return null
  }
}
