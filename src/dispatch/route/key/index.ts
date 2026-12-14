/**
 * A packet that picks its handler by key
 */
export type Keyed = {
  /**
   * Command name or opcode
   */
  readonly route: string | number
}
