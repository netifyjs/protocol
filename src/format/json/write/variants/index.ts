import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WriteEmitter } from '../emitter/index.ts'
import { JsonWriteNested } from '../nested/index.ts'
import type { WritePlan } from '../plan/index.ts'

/**
 * Emits byte writers for packets told apart by a tag
 * @class
 */
export class JsonWriteVariants {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Statements sizing and writing whichever variant is there
   * @param field the discriminated field
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param context compilation state
   * @param emitValue writes the fields of a variant
   */
  public static emit(
    field: DiscriminatedField<DiscriminatedVariants>,
    value: string,
    tag: string,
    sizeVar: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WritePlan {
    const direct = field.entries.length <= 16
    const owner = `dw_${tag}`
    if (!direct) {
      context.boundParameters.push(owner)
      context.boundValues.push(field)
      context.writeParameters.push(owner)
      context.writeValues.push(field)
    }

    const bounds: string[] = []
    const writes: string[] = []
    for (const entry of field.entries) {
      const lead = JsonWire.encodeUtf8(
        `{${JSON.stringify(field.tag)}:${JSON.stringify(entry.name)}`,
      )
      const helper = JsonWriteNested.helper(
        entry.type,
        entry,
        lead,
        value,
        context,
        emitValue,
      )
      let label: string
      if (direct) {
        const typeParam = `dt_${tag}_${String(entry.index)}`
        context.boundParameters.push(typeParam)
        context.boundValues.push(entry.type)
        context.writeParameters.push(typeParam)
        context.writeValues.push(entry.type)
        label = `case ${typeParam}:`
      } else {
        label = `case ${String(entry.index)}:`
      }

      bounds.push(`${label} nb_${tag} = ${helper.bound}(${value}); break`)
      writes.push(`${label} {`, helper.write, 'break', '}')
    }

    if (direct) {
      return {
        fixed: 0,
        bound: [
          `if (typeof ${value} !== 'object' || ${value} === null) return -1`,
          `let nb_${tag} = -1`,
          `switch (${value}.constructor) {`,
          ...bounds,
          '}',
          `if (nb_${tag} < 0) return -1`,
          `${sizeVar} += nb_${tag}`,
        ],
        write: [
          `if (typeof ${value} !== 'object' || ${value} === null) throw new Failure('Variant is unknown')`,
          `switch (${value}.constructor) {`,
          ...writes,
          "default: throw new Failure('Variant is unknown')",
          '}',
        ],
      }
    }

    return {
      fixed: 0,
      bound: [
        `let nb_${tag} = -1`,
        `switch (${owner}.of(${value})?.index) {`,
        ...bounds,
        '}',
        `if (nb_${tag} < 0) return -1`,
        `${sizeVar} += nb_${tag}`,
      ],
      write: [
        `switch (${owner}.of(${value})?.index) {`,
        ...writes,
        "default: throw new Failure('Variant is unknown')",
        '}',
      ],
    }
  }
}
