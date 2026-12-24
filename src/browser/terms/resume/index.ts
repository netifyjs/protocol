/**
 * How much a browser keeps for a dropped connection
 */
export type BrowserResumeOptions = {
  /**
   * Most packets kept, 1024 by default
   */
  readonly maxPackets?: number

  /**
   * Most bytes kept, 1 MiB by default
   */
  readonly maxBytes?: number
}
