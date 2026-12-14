import type { Route } from '../../route/index.ts'

/**
 * One discovered route method awaiting registration
 */
export type DiscoveredRoute = {
  /**
   * Method name on the handler instance
   */
  readonly name: string

  /**
   * Route metadata attached to the method
   */
  readonly route: Route
}
