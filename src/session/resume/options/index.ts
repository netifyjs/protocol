/**
 * How long and how much to keep for dropped players
 */
export type ResumeOptions = {
  /**
   * Milliseconds a dropped session waits, 30000 by default
   */
  readonly timeout?: number

  /**
   * Most packets kept per session, 1024 by default
   */
  readonly maxPackets?: number

  /**
   * Most bytes kept per session, 1 MiB by default
   */
  readonly maxBytes?: number

  /**
   * Most dropped sessions waiting at once, 10000 by default
   */
  readonly maxDropped?: number

  /**
   * Most dropped sessions waiting from one address, no limit by default
   */
  readonly maxDroppedPerAddress?: number

  /**
   * Lookups one address gets in ten seconds, no limit by default
   */
  readonly maxLookupsPerAddress?: number
}
