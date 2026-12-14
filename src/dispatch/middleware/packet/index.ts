import type { MiddlewareContext } from '../context/index.ts'

/**
 * Intercepts matched packets before and after their route handler runs
 */
export type PacketMiddleware<U = unknown> = (
  context: MiddlewareContext<U>,
  next: () => void | Promise<void>,
) => void | Promise<void>
