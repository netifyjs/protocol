import type { FieldType } from '../../../../field/base/index.ts'
import type { TreeWrite } from '../../../tree/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WritePlan } from '../plan/index.ts'

/**
 * Writes one value through JSON.stringify from inside a compiled writer
 * @class
 */
export class JsonWriteIsland {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Statements sizing and writing a value's text
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param context compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    context: JsonWriteContext,
  ): WritePlan {
    const writeParam = `il_${tag}`
    const text = `is_${tag}`
    context.boundParameters.push(writeParam)
    context.boundValues.push(
      JsonWriteIsland.writer(context.fields.writer(field)),
    )
    context.stashes = true

    return {
      fixed: 0,
      bound: [
        `const ${text} = ${writeParam}(${value})`,
        `if (${text} === null) return -1`,
        `stash.push(${text})`,
        `${sizeVar} += 3 * ${text}.length`,
      ],
      write: [
        `const ${text} = stash[taken++]`,
        `at += runtimeBytes.utf8Write(target, ${text}, at, 3 * ${text}.length)`,
      ],
    }
  }

  /**
   * Turns a value into JSON text, or null
   * @param write turns what the packet holds into a plain value
   */
  private static writer(write: TreeWrite): (value: unknown) => string | null {
    return (value: unknown): string | null => {
      try {
        const text: unknown = JSON.stringify(write(value))
        return typeof text === 'string' ? text : null
      } catch {
        return null
      }
    }
  }
}
