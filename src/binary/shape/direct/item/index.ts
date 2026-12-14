import type { FieldType } from '../../../../field/base/index.ts'

/**
 * One field entry queued for direct byte reading
 */
export type DirectReadItem = {
  /**
   * Field descriptor to decode
   */
  readonly field: FieldType<unknown>

  /**
   * Local variable receiving the decoded value
   */
  readonly valueName: string

  /**
   * Suffix for unique generated helper variables
   */
  readonly tag: string
}
