/**
 * Limits on a 64 bit field
 */
export type BigIntOptions = {
  /**
   * Smallest value allowed
   */
  readonly min?: bigint

  /**
   * Largest value allowed
   */
  readonly max?: bigint
}
