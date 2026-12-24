import { Compiled } from '../../../../compiled/index.ts'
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
   * Empty lead for discriminated variants whose tag is already matched
   */
  private static readonly empty: Uint8Array = new Uint8Array(0)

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
      false,
      value,
      context,
      emitValue,
    )
  }

  /**
   * Statements calling a variant packet's reader after its tag
   * @param type variant packet class
   * @param owner what the function is kept under
   * @param value variable to fill
   * @param context compilation state
   * @param emitValue reads each of its fields
   */
  public static readTagged(
    type: SchemaType<unknown>,
    owner: unknown,
    value: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string {
    return JsonReadNested.read(
      type,
      owner,
      JsonReadNested.empty,
      true,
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
   * @param hasLead whether a field precedes the schema's own entries
   * @param value variable to fill
   * @param context compilation state
   * @param emitValue reads each of its fields
   */
  private static read(
    type: SchemaType<unknown>,
    owner: unknown,
    lead: Uint8Array,
    hasLead: boolean,
    value: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string {
    return context.nesting.read(owner, value, (id: number): readonly string[] =>
      JsonReadNested.steps(type, id, lead, hasLead, context, emitValue),
    )
  }

  /**
   * Statements reading an object into `made`
   * @param type the packet class inside
   * @param helperId number its variables carry
   * @param lead bytes it opens with
   * @param hasLead whether a field precedes the schema's own entries
   * @param context compilation state
   * @param emitValue reads a field
   */
  private static steps(
    type: SchemaType<unknown>,
    helperId: number,
    lead: Uint8Array,
    hasLead: boolean,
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

    const fieldSteps: string[] = []
    const nestedFields: string[] = []
    const nestedArgs: string[] = []
    const sepName = `sep_${String(helperId)}`
    let sepState: 'false' | 'true' | 'dynamic' = hasLead ? 'true' : 'false'
    let pendingLead = lead.length > 0
    let needsSep = false

    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const subField = entry.field
      const fieldVar = `nv_${String(helperId)}_${String(index)}`
      const subTag = `n${String(helperId)}_${String(index)}`
      const rawKey = `${JSON.stringify(entry.name)}:`
      const rawKeyBytes = JsonWire.encodeUtf8(rawKey)
      const commaKeyBytes = JsonWire.encodeUtf8(`,${rawKey}`)
      const isLast = index === nestedSchema.entries.length - 1
      const currentSep = sepState

      const gap = JsonReadGap.emit(
        entry,
        fieldVar,
        subTag,
        (step: readonly string[]): readonly string[] => {
          if (currentSep === 'true') {
            return [
              `if (${JsonWire.emitByteCondition(commaKeyBytes)}) {`,
              `at += ${String(commaKeyBytes.length)}`,
              ...step,
              '}',
            ]
          }

          if (currentSep === 'false') {
            return [
              `if (${JsonWire.emitByteCondition(rawKeyBytes)}) {`,
              `at += ${String(rawKeyBytes.length)}`,
              ...(isLast ? [] : [`${sepName} = true`]),
              ...step,
              '}',
            ]
          }

          return [
            `let matched_${subTag} = false`,
            `if (${sepName}) {`,
            `if (${JsonWire.emitByteCondition(commaKeyBytes)}) { at += ${String(commaKeyBytes.length)}; matched_${subTag} = true }`,
            '} else {',
            `if (${JsonWire.emitByteCondition(rawKeyBytes)}) { at += ${String(rawKeyBytes.length)}; matched_${subTag} = true; ${sepName} = true }`,
            '}',
            `if (matched_${subTag}) {`,
            ...step,
            '}',
          ]
        },
        context,
        emitValue,
      )
      if (gap === null) {
        if (currentSep === 'false' && pendingLead) {
          const merged = JsonWire.encodeUtf8(`{${rawKey}`)
          pendingLead = false
          fieldSteps.push(JsonWire.emitByteMatch(merged))
        } else if (currentSep === 'false') {
          fieldSteps.push(JsonWire.emitByteMatch(rawKeyBytes))
        } else if (currentSep === 'true') {
          fieldSteps.push(JsonWire.emitByteMatch(commaKeyBytes))
        } else {
          fieldSteps.push(
            `if (${sepName}) { if (at >= end || bytes[at] !== 0x2c) return null; at += 1 }`,
            JsonWire.emitByteMatch(rawKeyBytes),
          )
        }

        fieldSteps.push(
          `let ${fieldVar}`,
          emitValue(subField, fieldVar, subTag, 'object', context),
        )
        sepState = 'true'
      } else {
        if (pendingLead) {
          fieldSteps.push(JsonWire.emitByteMatch(lead))
          pendingLead = false
        }

        if (currentSep === 'false' && !isLast) {
          needsSep = true
          sepState = 'dynamic'
        }

        fieldSteps.push(...gap)
      }

      nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
      nestedArgs.push(fieldVar)
    }

    if (pendingLead) fieldSteps.push(JsonWire.emitByteMatch(lead))

    const nestedSteps: string[] = [
      `if (depth >= ${String(JsonWire.deepest)}) return null`,
      'depth += 1',
      ...(needsSep ? [`let ${sepName} = false`] : []),
      ...fieldSteps,
    ]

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
