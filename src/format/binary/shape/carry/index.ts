import { BinaryTraits } from '../../../bytes/traits/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { FieldParts } from '../../../../field/parts/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'

/**
 * Tells which values go from sizing to writing through the stash
 * @class
 */
export class BinaryCarry {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether sizing a field works out something its writer needs
   * @param field any field
   */
  public static readonly field = (field: FieldType<unknown>): boolean => {
    switch (field.kind) {
      case 'json':
      case 'custom':
        return true
      case 'transform':
      case 'union':
        return BinaryTraits.of(field).most === null
      default:
        return false
    }
  }

  /**
   * Whether any field of a packet does
   * @param type packet class
   */
  public static packet(type: SchemaType<unknown>): boolean {
    return FieldParts.packetSome(type, BinaryCarry.field, new Set<unknown>())
  }
}
