import type { Handler } from '../../../guard/chain/index.ts'

/**
 * Bound packet handler paired with its route name
 */
export type BoundRoute = {
  /**
   * Wrapped route handler
   */
  readonly handler: Handler
  /**
   * Route label for middleware context
   */
  readonly name: string
}
