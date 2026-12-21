import { Compiled } from '../../../compiled/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WriteEmitter } from '../emitter/index.ts'
import type { WriteHelper } from '../helper/index.ts'
import type { WritePlan } from '../plan/index.ts'
import { JsonWritePrimitives } from '../primitives/index.ts'

/**
 * Emits direct JSON byte sizer and writer helpers for nested packet schemas
 * @class
 */
export class JsonWriteNested {
  /**
   * Opening brace of a packet with nothing in front
   */
  private static readonly brace: Uint8Array = Uint8Array.of(0x7b)

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Statements calling a nested packet's sizer and writer
   * @param type nested packet class
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param context compilation state
   * @param emitValue writes each of its fields
   */
  public static emit(
    type: SchemaType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WritePlan {
    const helper = JsonWriteNested.helper(
      type,
      type,
      JsonWriteNested.brace,
      value,
      context,
      emitValue,
    )

    return {
      fixed: 0,
      bound: [
        `const nb_${tag} = ${helper.bound}(${value})`,
        `if (nb_${tag} < 0) return -1`,
        `${sizeVar} += nb_${tag}`,
      ],
      write: [helper.write],
    }
  }

  /**
   * Names of the functions sizing and writing a nested packet
   * @param type nested packet class
   * @param owner what the functions are kept under
   * @param lead bytes in front of its first field
   * @param value variable holding it
   * @param context compilation state
   * @param emitValue writes each of its fields
   */
  public static helper(
    type: SchemaType<unknown>,
    owner: unknown,
    lead: Uint8Array,
    value: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WriteHelper {
    const write = context.nesting.write(
      owner,
      value,
      (id: number): readonly string[] =>
        JsonWriteNested.steps(type, id, lead, context, emitValue),
    )

    return { bound: `bn_${String(context.nesting.numberOf(owner))}`, write }
  }

  /**
   * Statements writing an object from `packet`, leaving its sizer behind
   * @param type the packet class inside
   * @param helperId number its variables carry
   * @param lead bytes it opens with
   * @param context compilation state
   * @param emitValue writes a field
   */
  private static steps(
    type: SchemaType<unknown>,
    helperId: number,
    lead: Uint8Array,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): readonly string[] {
    const nestedSchema = type.schema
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
      ...(lead.length === 1
        ? ['target[at++] = 0x7b']
        : JsonWritePrimitives.emitStaticLiteral(lead, context)),
      `let sep_${String(helperId)} = ${String(lead.length > 1)}`,
    )
    let nestedFixed = 1 + lead.length

    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const subField = entry.field
      const subKey = Compiled.key(entry.name)
      const subVar = `nv_${String(helperId)}_${String(index)}`
      const subTag = `n${String(helperId)}_${String(index)}`
      const rawKeyBytes = JsonWire.encodeUtf8(`${JSON.stringify(entry.name)}:`)
      if (subField instanceof OptionalField) {
        const inner = emitValue(
          subField.inner,
          subVar,
          `${subTag}_o`,
          'local',
          context,
        )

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
        const step = emitValue(subField, subVar, subTag, 'local', context)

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
    nestedWriteSteps.push('target[at++] = 0x7d', 'depth -= 1')
    context.boundHelpers.push(
      [
        `function bn_${String(helperId)}(packet) {`,
        ...nestedBoundSteps,
        '}',
      ].join('\n'),
    )

    return nestedWriteSteps
  }
}
