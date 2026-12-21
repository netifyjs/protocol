import { Compiled } from '../../../compiled/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { Packet } from '../../../../packet/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonReadContext } from '../context/index.ts'
import type { ReadEmitter } from '../emitter/index.ts'
import { JsonReadGap } from '../gap/index.ts'

/**
 * Emits canonical JSON byte read helpers for nested packet schemas
 * @class
 */
export class JsonReadNested {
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
   * Statements calling a nested packet's reader
   * @param type nested packet class
   * @param value local variable to receive it
   * @param context compilation state
   * @param emitValue reads each of its fields
   */
  public static emit(
    type: SchemaType<unknown>,
    value: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string {
    return JsonReadNested.read(
      type,
      type,
      JsonReadNested.brace,
      value,
      context,
      emitValue,
    )
  }

  /**
   * Name of the function reading a nested packet
   * @param type nested packet class
   * @param owner what the function is kept under
   * @param lead bytes in front of its first field
   * @param value variable to fill
   * @param context compilation state
   * @param emitValue reads each of its fields
   */
  public static read(
    type: SchemaType<unknown>,
    owner: unknown,
    lead: Uint8Array,
    value: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string {
    return context.nesting.read(owner, value, (id: number): readonly string[] =>
      JsonReadNested.steps(type, id, lead, context, emitValue),
    )
  }

  /**
   * Statements reading an object into `made`
   * @param type the packet class inside
   * @param helperId number its variables carry
   * @param lead bytes it opens with
   * @param context compilation state
   * @param emitValue reads a field
   */
  private static steps(
    type: SchemaType<unknown>,
    helperId: number,
    lead: Uint8Array,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): readonly string[] {
    const nestedSchema = type.schema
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
      JsonWire.emitByteMatch(lead),
      'depth += 1',
      `let sep_${String(helperId)} = ${String(lead.length > 1)}`,
    ]
    const nestedFields: string[] = []
    const nestedArgs: string[] = []
    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const subField = entry.field
      const fieldVar = `nv_${String(helperId)}_${String(index)}`
      const subTag = `n${String(helperId)}_${String(index)}`
      const rawKeyBytes = JsonWire.encodeUtf8(`${JSON.stringify(entry.name)}:`)
      const commaKeyBytes = JsonWire.encodeUtf8(
        `,${JSON.stringify(entry.name)}:`,
      )
      const gap = JsonReadGap.emit(
        entry,
        fieldVar,
        subTag,
        (step: readonly string[]): readonly string[] => [
          `let matched_${subTag} = false`,
          `if (sep_${String(helperId)}) {`,
          `if (${JsonWire.emitByteCondition(commaKeyBytes)}) { at += ${String(commaKeyBytes.length)}; matched_${subTag} = true }`,
          '} else {',
          `if (${JsonWire.emitByteCondition(rawKeyBytes)}) { at += ${String(rawKeyBytes.length)}; matched_${subTag} = true; sep_${String(helperId)} = true }`,
          '}',
          `if (matched_${subTag}) {`,
          ...step,
          '}',
        ],
        context,
        emitValue,
      )
      if (gap === null) {
        nestedSteps.push(
          `if (sep_${String(helperId)}) { if (at >= end || bytes[at] !== 0x2c) return null; at += 1 } else { sep_${String(helperId)} = true }`,
          JsonWire.emitByteMatch(rawKeyBytes),
          `let ${fieldVar}`,
          emitValue(subField, fieldVar, subTag, 'object', context),
        )
      } else {
        nestedSteps.push(...gap)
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
        `made = ${build}`,
        `if (${schemaParam}.breach(made) !== null) return null`,
      )
    } else {
      nestedSteps.push(
        'if (at >= end || bytes[at] !== 0x7d) return null',
        'at += 1',
        'depth -= 1',
        `made = ${build}`,
      )
    }

    return nestedSteps
  }
}
