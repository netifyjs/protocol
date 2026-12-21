import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonReadContext } from '../context/index.ts'
import type { ReadEmitter } from '../emitter/index.ts'
import { JsonReadNested } from '../nested/index.ts'

/**
 * Emits byte readers for packets told apart by a tag
 * @class
 */
export class JsonReadVariants {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Statements reading whichever variant the tag names
   * @param field the discriminated field
   * @param value local variable to receive it
   * @param context compilation state
   * @param emitValue reads the fields of a variant
   */
  public static emit(
    field: DiscriminatedField<DiscriminatedVariants>,
    value: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string {
    const cases = field.entries.map((entry): string => {
      const lead = JsonWire.encodeUtf8(
        `{${JSON.stringify(field.tag)}:${JSON.stringify(entry.name)}`,
      )
      const helper = JsonReadNested.helper(
        entry.type,
        entry,
        lead,
        context,
        emitValue,
      )

      return `if (${JsonWire.emitByteCondition(lead)}) ${value} = ${helper}()`
    })

    return [
      cases.join('\nelse '),
      'else return null',
      `if (${value} === null) return null`,
    ].join('\n')
  }
}
