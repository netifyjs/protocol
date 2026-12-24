import type { EntityRecord } from '../record/index.ts'

/**
 * An entity of any class
 */
export type AnyEntity = {
  /**
   * Number the world knows it by, or 0
   */
  readonly id: number

  /**
   * What's kept about its fields
   */
  readonly sync: EntityRecord

  /**
   * Its id and fields, for logs
   */
  toJSON(): Record<string, unknown>
}
