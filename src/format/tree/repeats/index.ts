import type { FieldType } from '../../../field/base/index.ts'
import { FieldFamily } from '../../../field/family/index.ts'
import { FieldParts } from '../../../field/parts/index.ts'

/**
 * Picks out lists, sets and maps that go through a plain value in one go
 * @class
 */
export class TreeRepeats {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether a field repeats something with no byte form of its own
   * @param field any field
   */
  public static whole(field: FieldType<unknown>): boolean {
    switch (FieldFamily.of(field)) {
      case 'list':
      case 'set':
      case 'map':
        return FieldParts.some(field, TreeRepeats.plain, new Set<unknown>())
      default:
        return false
    }
  }

  /**
   * Whether a field always goes through a plain value
   * @param field any field
   */
  private static readonly plain = (field: FieldType<unknown>): boolean => {
    switch (FieldFamily.of(field)) {
      case 'union':
      case 'json':
      case 'custom':
        return true
      default:
        return false
    }
  }
}
