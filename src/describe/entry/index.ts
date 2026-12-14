import type { FieldDescription } from '../field/index.ts'

/**
 * Key and value descriptions for a map field
 */
export type MapEntryDescription = {
  /**
   * Key field shape
   */
  readonly key: FieldDescription

  /**
   * Value field shape
   */
  readonly value: FieldDescription
}
