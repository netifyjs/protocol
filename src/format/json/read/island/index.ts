import type { FieldType } from '../../../../field/base/index.ts'
import { JsonField } from '../../../../field/json/index.ts'
import type { TreeRead } from '../../../tree/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonReadContext } from '../context/index.ts'

/**
 * Reads one value through JSON.parse from inside a compiled reader
 * @class
 */
export class JsonReadIsland {
  /**
   * Stands for text that isn't the value it should be
   */
  private static readonly refused: unique symbol = Symbol('refused')

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Statements handing a value's text to its plain reader
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: JsonReadContext,
  ): string {
    const readParam = `il_${tag}`
    const missParam = `im_${tag}`
    context.parameters.push(readParam, missParam)
    context.values.push(
      JsonReadIsland.reader(context.fields.reader(field)),
      JsonReadIsland.refused,
    )

    return [
      `const ie_${tag} = Wire.skip(bytes, at, end)`,
      `if (ie_${tag} < 0) return null`,
      `${value} = ${readParam}(runtimeBytes.utf8Slice(bytes, at, ie_${tag}), depth)`,
      `if (${value} === ${missParam}) return null`,
      `at = ie_${tag}`,
    ].join('\n')
  }

  /**
   * Parses text and reads the plain value in it
   * @param read turns the plain value into what the packet holds
   */
  private static reader(
    read: TreeRead,
  ): (text: string, depth: number) => unknown {
    return (text: string, depth: number): unknown => {
      try {
        JsonField.scan(text, JsonWire.deepest - depth, 'Packet is too deep')
        return read(JSON.parse(text))
      } catch {
        return JsonReadIsland.refused
      }
    }
  }
}
