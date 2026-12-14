import type { FieldType } from '../../field/base/index.ts'

/**
 * One named field of a schema
 */
export type SchemaEntry = {
  /**
   * Property it lives under
   */
  readonly name: string

  /**
   * Field definition
   */
  readonly field: FieldType<unknown>
}
