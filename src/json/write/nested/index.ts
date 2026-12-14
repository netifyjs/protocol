import { Compiled } from '../../../compiled/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WriteEmitter } from '../emitter/index.ts'
import type { WritePlan } from '../plan/index.ts'
import { JsonWritePrimitives } from '../primitives/index.ts'

/**
 * Emits direct JSON byte sizer and writer helpers for nested packet schemas
 * @class
 */
export class JsonWriteNested {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Bound and write plan and inner helpers for a nested packet schema, or null
   * @param type the nested packet class
   * @param value local variable holding the nested object
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param context compilation state
   * @param emitValue recursive field write emitter
   */
  public static emit(
    type: SchemaType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WritePlan | null {
    let helper = context.helperNames.get(type)
    if (helper === undefined) {
      const nestedSchema = type.schema
      const helperId = context.nextHelper++
      const boundName = `bn_${String(helperId)}`
      const writeName = `wn_${String(helperId)}`
      helper = { bound: boundName, write: writeName }
      context.helperNames.set(type, helper)

      const nestedBoundSteps: string[] = [
        "if (typeof packet !== 'object' || packet === null) return -1",
        `if (depth >= ${String(JsonWire.deepest)}) return -1`,
        'depth += 1',
      ]
      const nestedWriteSteps: string[] = [
        "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
        `if (depth >= ${String(JsonWire.deepest)}) throw new Failure('Value is too deep')`,
        'depth += 1',
      ]
      if (nestedSchema.rules.length > 0) {
        const schemaParam = `ns_${String(helperId)}`
        context.writeParameters.push(schemaParam)
        context.writeValues.push(nestedSchema)
        nestedWriteSteps.push(
          `const nr = ${schemaParam}.breach(packet)`,
          'if (nr !== null) throw new Failure(nr)',
        )
      }

      nestedWriteSteps.push(
        'target[at++] = 0x7b',
        `let sep_${String(helperId)} = false`,
      )
      let nestedFixed = 2

      for (let index = 0; index < nestedSchema.entries.length; index++) {
        const entry = nestedSchema.entries[index]
        if (entry === undefined) continue

        const subField = entry.field
        const subKey = Compiled.key(entry.name)
        const subVar = `nv_${String(helperId)}_${String(index)}`
        const subTag = `n${String(helperId)}_${String(index)}`
        const rawKeyBytes = JsonWire.encodeUtf8(
          `${JSON.stringify(entry.name)}:`,
        )
        if (subField instanceof OptionalField) {
          const inner = emitValue(
            subField.inner,
            subVar,
            `${subTag}_o`,
            'local',
            'false',
            context,
          )
          if (inner === null) return null

          nestedBoundSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            `local += ${String(1 + rawKeyBytes.length + inner.fixed)}`,
            ...inner.bound,
            '}',
          )
          nestedWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            `if (sep_${String(helperId)}) { target[at++] = 0x2c } else { sep_${String(helperId)} = true }`,
            ...JsonWritePrimitives.emitStaticLiteral(rawKeyBytes, context),
            ...inner.write,
            '}',
          )
          if (subField.rules.length > 0) {
            const ruleParam = `rf_${subTag}`
            context.writeParameters.push(ruleParam)
            context.writeValues.push(subField)
            nestedWriteSteps.push(
              `const rr_${subTag} = ${ruleParam}.breach(${subVar})`,
              `if (rr_${subTag} !== null) throw new Failure(rr_${subTag})`,
            )
          }
        } else {
          const step = emitValue(
            subField,
            subVar,
            subTag,
            'local',
            'false',
            context,
          )
          if (step === null) return null

          nestedFixed += 1 + rawKeyBytes.length + step.fixed
          if (step.bound.length > 0) {
            nestedBoundSteps.push(
              `const ${subVar} = packet[${subKey}]`,
              ...step.bound,
            )
          }

          nestedWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (sep_${String(helperId)}) { target[at++] = 0x2c } else { sep_${String(helperId)} = true }`,
            ...JsonWritePrimitives.emitStaticLiteral(rawKeyBytes, context),
            ...step.write,
          )
        }
      }

      nestedBoundSteps.splice(3, 0, `let local = ${String(nestedFixed)}`)
      nestedBoundSteps.push('depth -= 1', 'return local')
      nestedWriteSteps.push('target[at++] = 0x7d', 'depth -= 1', 'return true')
      context.boundHelpers.push(
        [`function ${boundName}(packet) {`, ...nestedBoundSteps, '}'].join(
          '\n',
        ),
      )
      context.writeHelpers.push(
        [`function ${writeName}(packet) {`, ...nestedWriteSteps, '}'].join(
          '\n',
        ),
      )
    }

    return {
      fixed: 0,
      bound: [
        `const nb_${tag} = ${helper.bound}(${value})`,
        `if (nb_${tag} < 0) return -1`,
        `${sizeVar} += nb_${tag}`,
      ],
      write: [`if (!${helper.write}(${value})) return ${failReturn}`],
    }
  }
}
