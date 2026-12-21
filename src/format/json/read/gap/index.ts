import { FallbackField } from '../../../../field/fallback/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import type { SchemaEntry } from '../../../../schema/index.ts'
import type { JsonReadContext } from '../context/index.ts'
import type { ReadEmitter } from '../emitter/index.ts'

/**
 * Emits byte readers for fields that can be left out
 * @class
 */
export class JsonReadGap {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Statements for a field whose key may be missing, or null
   * @param entry the field and its name
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param found statements running a step if the key is there
   * @param context compilation state
   * @param emitValue reads the value itself
   */
  public static emit(
    entry: SchemaEntry,
    value: string,
    tag: string,
    found: (step: readonly string[]) => readonly string[],
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): readonly string[] | null {
    const field = entry.field
    const optional = field instanceof OptionalField
    if (!optional && !FallbackField.is(field)) return null

    const inner = emitValue(field.inner, value, `${tag}_o`, 'object', context)
    const steps = optional
      ? [
          `let ${value} = null`,
          ...found([
            'if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { at += 4 }',
            'else {',
            inner,
            '}',
          ]),
        ]
      : [`let ${value}`, ...found([inner]), `else ${value} = ff_${tag}.fresh()`]

    if (!optional) {
      context.parameters.push(`ff_${tag}`)
      context.values.push(field)
    }

    if (field.rules.length > 0) {
      context.parameters.push(`rf_${tag}`)
      context.values.push(field)
      steps.push(`if (rf_${tag}.breach(${value}) !== null) return null`)
    }

    return steps
  }
}
