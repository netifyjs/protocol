import type { FieldType } from '../../../field/base/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { FallbackField } from '../../../field/fallback/index.ts'
import { FieldParts } from '../../../field/parts/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import type { SchemaType } from '../../../schema/index.ts'

/**
 * Checks what binary packets are made of
 * @class
 */
export class BinaryFieldInspector {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Why a packet can't go on a binary wire, or null
   * @param type packet class
   */
  public static refusal(type: SchemaType<unknown>): string | null {
    const entries = type.schema.entries
    const seen = new Set<unknown>()

    for (let index = 0; index < entries.length; index++) {
      const field = entries[index]?.field
      if (field === undefined) continue

      const last = index === entries.length - 1
      if (last && BinaryFieldInspector.rest(field)) continue
      if (FieldParts.some(field, BinaryFieldInspector.rest, seen)) {
        return 'Rest of the packet must come last'
      }
    }

    return null
  }

  /**
   * Whether a field takes whatever is left of the packet
   * @param field any field
   */
  private static readonly rest = (field: FieldType<unknown>): boolean => {
    if (FallbackField.is(field) || TransformField.is(field)) {
      return BinaryFieldInspector.rest(field.inner)
    }

    return (
      field instanceof BytesField && field.prefix === 0 && field.fixed === null
    )
  }
}
