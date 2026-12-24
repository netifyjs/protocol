import { Compiled } from '../../../../compiled/index.ts'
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

    const fieldWriteSteps: string[] = []
    const sepName = `sep_${String(helperId)}`
    let sepState: 'false' | 'true' | 'dynamic' =
      lead.length > 1 ? 'true' : 'false'
    let pendingLead: Uint8Array | null = lead
    let needsSep = false
    let nestedFixed = 1

    const flushLead = (): void => {
      if (pendingLead === null) return

      nestedFixed += pendingLead.length
      fieldWriteSteps.push(
        ...(pendingLead.length === 1
          ? ['target[at++] = 0x7b']
          : JsonWritePrimitives.emitStaticLiteral(pendingLead, context)),
      )
      pendingLead = null
    }

    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const subField = entry.field
      const subKey = Compiled.key(entry.name)
      const subVar = `nv_${String(helperId)}_${String(index)}`
      const subTag = `n${String(helperId)}_${String(index)}`
      const rawKey = `${JSON.stringify(entry.name)}:`
      const rawKeyBytes = JsonWire.encodeUtf8(rawKey)
      const commaKeyBytes = JsonWire.encodeUtf8(`,${rawKey}`)
      const isLast = index === nestedSchema.entries.length - 1

      if (subField instanceof OptionalField) {
        flushLead()
        const inner = emitValue(
          subField.inner,
          subVar,
          `${subTag}_o`,
          'local',
          context,
        )

        if (sepState === 'true') {
          nestedBoundSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            `local += ${String(commaKeyBytes.length + inner.fixed)}`,
            ...inner.bound,
            '}',
          )
          fieldWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            ...JsonWritePrimitives.emitStaticLiteral(commaKeyBytes, context),
            ...inner.write,
            '}',
          )
        } else if (sepState === 'false') {
          if (!isLast) {
            needsSep = true
            sepState = 'dynamic'
          }

          nestedBoundSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            `local += ${String(rawKeyBytes.length + inner.fixed)}`,
            ...inner.bound,
            '}',
          )
          fieldWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            ...(isLast ? [] : [`${sepName} = true`]),
            ...JsonWritePrimitives.emitStaticLiteral(rawKeyBytes, context),
            ...inner.write,
            '}',
          )
        } else {
          needsSep = true
          nestedBoundSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            `local += ${String(commaKeyBytes.length + inner.fixed)}`,
            ...inner.bound,
            '}',
          )
          fieldWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${subVar} !== null) {`,
            `if (${sepName}) { target[at++] = 0x2c } else { ${sepName} = true }`,
            ...JsonWritePrimitives.emitStaticLiteral(rawKeyBytes, context),
            ...inner.write,
            '}',
          )
        }

        if (subField.rules.length > 0) {
          const ruleParam = `rf_${subTag}`
          context.writeParameters.push(ruleParam)
          context.writeValues.push(subField)
          fieldWriteSteps.push(
            `const rr_${subTag} = ${ruleParam}.breach(${subVar})`,
            `if (rr_${subTag} !== null) throw new Failure(rr_${subTag})`,
          )
        }
      } else {
        const step = emitValue(subField, subVar, subTag, 'local', context)
        if (step.bound.length > 0) {
          nestedBoundSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            ...step.bound,
          )
        }

        if (sepState === 'false') {
          const merged = JsonWire.encodeUtf8(`{${rawKey}`)
          pendingLead = null
          nestedFixed += merged.length + step.fixed
          fieldWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            ...JsonWritePrimitives.emitStaticLiteral(merged, context),
            ...step.write,
          )
        } else if (sepState === 'true') {
          let keyChunk = commaKeyBytes
          if (pendingLead !== null) {
            const combined = new Uint8Array(
              pendingLead.length + commaKeyBytes.length,
            )
            combined.set(pendingLead, 0)
            combined.set(commaKeyBytes, pendingLead.length)
            keyChunk = combined
            pendingLead = null
          }

          nestedFixed += keyChunk.length + step.fixed
          fieldWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            ...JsonWritePrimitives.emitStaticLiteral(keyChunk, context),
            ...step.write,
          )
        } else {
          nestedFixed += commaKeyBytes.length + step.fixed
          fieldWriteSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            `if (${sepName}) target[at++] = 0x2c`,
            ...JsonWritePrimitives.emitStaticLiteral(rawKeyBytes, context),
            ...step.write,
          )
        }

        sepState = 'true'
      }
    }

    flushLead()
    if (needsSep) nestedWriteSteps.push(`let ${sepName} = false`)
    nestedWriteSteps.push(...fieldWriteSteps)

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
