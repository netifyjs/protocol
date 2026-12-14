/**
 * Limits on a date field
 */
export type DateOptions = {
  /**
   * Earliest date allowed
   */
  readonly min?: Date

  /**
   * Latest date allowed
   */
  readonly max?: Date
}
