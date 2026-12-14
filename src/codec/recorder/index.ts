/**
 * Shared invalid-packet counter owned by a session
 */
export type InvalidRecorder = {
  /**
   * Records one invalid inbound packet and returns the cumulative count
   */
  recordInvalid(): number
}
