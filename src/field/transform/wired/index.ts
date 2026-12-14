/**
 * A packet value turned into what goes on the wire
 */
export type Wired = {
  /**
   * The value the inner field sends
   */
  readonly wire: unknown
}
