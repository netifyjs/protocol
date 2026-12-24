/**
 * Limits on what's kept for a resume
 */
export type ResumeLimits = {
  /**
   * Most packets to keep
   */
  readonly maxPackets: number

  /**
   * Most bytes to keep
   */
  readonly maxBytes: number
}
