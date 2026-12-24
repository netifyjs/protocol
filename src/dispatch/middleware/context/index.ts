import type { Session } from '../../../session/client/session/index.ts'

/**
 * Context passed to dispatcher middleware around a matched packet route
 */
export type MiddlewareContext<U = unknown> = {
  /**
   * Connection or peer that sent the packet
   */
  readonly session: Session<U>

  /**
   * Decoded packet being dispatched
   */
  readonly packet: object

  /**
   * Name of the matched handler route
   */
  readonly route: string
}
