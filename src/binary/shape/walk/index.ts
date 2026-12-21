import type { ShapeResolver } from '../resolver/index.ts'

/**
 * Shared state while inlining the bound of a packet
 */
export type BoundWalk = {
  /**
   * Nested shape compiler
   */
  readonly resolve: ShapeResolver

  /**
   * Nested packet classes already on the current walk
   */
  readonly seen: Set<unknown>

  /**
   * Fields inlined so far
   */
  fields: number
}
