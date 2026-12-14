/**
 * Logical clock and owning shard identifying a remote registration version
 */
export type RegistrationStamp = {
  /**
   * Monotonic logical clock assigned on registration
   */
  readonly clock: number

  /**
   * Shard holding the registration
   */
  readonly shard: number
}
