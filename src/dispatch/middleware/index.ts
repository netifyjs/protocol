import type { Session } from '../session/index.ts'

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

/**
 * Intercepts matched packets before and after their route handler runs
 */
export type PacketMiddleware<U = unknown> = (
  context: MiddlewareContext<U>,
  next: () => void | Promise<void>,
) => void | Promise<void>
