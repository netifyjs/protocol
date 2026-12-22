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
    const prefix = JsonWire.encodeUtf8(`{${JSON.stringify(field.tag)}:"`)
    const cases = field.entries.map((entry): string => {
      const rest = JsonWire.encodeUtf8(JSON.stringify(entry.name).slice(1))
      const step = JsonReadNested.readTagged(
        entry.type,
        entry,
        value,
        context,
        emitValue,
      )

      return `if (${JsonWire.emitByteCondition(rest)}) {\nat += ${String(rest.length)}\n${step}\n}`
    })

    return [
      JsonWire.emitByteMatch(prefix),
      cases.join('\nelse '),
      'else return null',
    ].join('\n')
  }
}
