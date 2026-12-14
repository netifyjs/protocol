import { Compiled } from '../../../compiled/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { Packet } from '../../../packet/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonReadContext } from '../context/index.ts'
import type { ReadEmitter } from '../emitter/index.ts'

/**
 * Emits canonical JSON byte read helpers for nested packet schemas
 * @class
 */
export class JsonReadNested {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Read statements and inner helper declaration for a nested packet schema, or null
   * @param type the nested packet class
   * @param value target variable name
   * @param context compilation state
   * @param emitValue recursive field read emitter
   */
  public static emit(
    type: SchemaType<unknown>,
    value: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string | null {
    let helper = context.helperNames.get(type)
    if (helper === undefined) {
      const nestedSchema = type.schema
      const helperId = context.nextHelper++
      helper = `rn_${String(helperId)}`
      context.helperNames.set(type, helper)

      const nestedMaker = Packet.maker<unknown>(type)
      const typeParam = `nt_${String(helperId)}`
      const makerParam = `nm_${String(helperId)}`
      const schemaParam = `ns_${String(helperId)}`
      context.parameters.push(typeParam)
      context.values.push(type)
      if (nestedMaker !== null) {
        context.parameters.push(makerParam)
        context.values.push(nestedMaker)
      }

      if (nestedSchema.rules.length > 0) {
        context.parameters.push(schemaParam)
        context.values.push(nestedSchema)
      }

      const nestedSteps: string[] = [
        `if (depth >= ${String(JsonWire.deepest)}) return null`,
        'if (at >= end || bytes[at] !== 0x7b) return null',
        'at += 1',
        'depth += 1',
        `let sep_${String(helperId)} = false`,
      ]
      const nestedFields: string[] = []
      const nestedArgs: string[] = []
      for (let index = 0; index < nestedSchema.entries.length; index++) {
        const entry = nestedSchema.entries[index]
        if (entry === undefined) continue

        const subField = entry.field
        const fieldVar = `nv_${String(helperId)}_${String(index)}`
        const subTag = `n${String(helperId)}_${String(index)}`
        const rawKeyBytes = JsonWire.encodeUtf8(
          `${JSON.stringify(entry.name)}:`,
        )
        if (subField instanceof OptionalField) {
          const innerStep = emitValue(
            subField.inner,
            fieldVar,
            `${subTag}_o`,
            'object',
            context,
          )
          if (innerStep === null) return null

          const commaKeyBytes = JsonWire.encodeUtf8(
            `,${JSON.stringify(entry.name)}:`,
          )
          nestedSteps.push(
            `let ${fieldVar} = null`,
            `let matched_${subTag} = false`,
            `if (sep_${String(helperId)}) {`,
            `if (${JsonWire.emitByteCondition(commaKeyBytes)}) { at += ${String(commaKeyBytes.length)}; matched_${subTag} = true }`,
            '} else {',
            `if (${JsonWire.emitByteCondition(rawKeyBytes)}) { at += ${String(rawKeyBytes.length)}; matched_${subTag} = true; sep_${String(helperId)} = true }`,
            '}',
            `if (matched_${subTag}) {`,
            'if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { at += 4 }',
            'else {',
            innerStep,
            '}',
            '}',
          )
          if (subField.rules.length > 0) {
            const ruleParam = `rf_${subTag}`
            context.parameters.push(ruleParam)
            context.values.push(subField)
            nestedSteps.push(
              `if (${ruleParam}.breach(${fieldVar}) !== null) return null`,
            )
          }
        } else {
          const valueStep = emitValue(
            subField,
            fieldVar,
            subTag,
            'object',
            context,
          )
          if (valueStep === null) return null

          nestedSteps.push(
            `if (sep_${String(helperId)}) { if (at >= end || bytes[at] !== 0x2c) return null; at += 1 } else { sep_${String(helperId)} = true }`,
            JsonWire.emitByteMatch(rawKeyBytes),
            `let ${fieldVar}`,
            valueStep,
          )
        }

        nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
        nestedArgs.push(fieldVar)
      }

      const build =
        nestedMaker === null
          ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
          : `new ${makerParam}(${nestedArgs.join(', ')})`
      if (nestedSchema.rules.length > 0) {
        nestedSteps.push(
          'if (at >= end || bytes[at] !== 0x7d) return null',
          'at += 1',
          'depth -= 1',
          `const nested = ${build}`,
          `if (${schemaParam}.breach(nested) !== null) return null`,
          'return nested',
        )
      } else {
        nestedSteps.push(
          'if (at >= end || bytes[at] !== 0x7d) return null',
          'at += 1',
          'depth -= 1',
          `return ${build}`,
        )
      }

      context.helpers.push(
        [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
      )
    }

    return `${value} = ${helper}()\nif (${value} === null) return null`
  }
}
