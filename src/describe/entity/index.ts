import type { SchemaDescription } from '../schema/index.ts'

/**
 * Entity class a protocol shares
 */
export type EntityDescription = {
  /**
   * Number on the wire
   */
  readonly number: number

  /**
   * Entity class name
   */
  readonly type: string

  /**
   * Schema fields
   */
  readonly fields: SchemaDescription
}
