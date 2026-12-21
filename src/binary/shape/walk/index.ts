/**
 * Shared state while inlining the bound of a packet
 */
export type BoundWalk = {
  /**
   * Nested packet classes already on the current walk
   */
  readonly seen: Set<unknown>

  /**
   * Fields inlined so far
   */
  fields: number
}
