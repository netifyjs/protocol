import type { Session } from '../../../session/client/session/index.ts'

/**
 * A handler method the way the dispatcher calls it
 */
export type RouteMethod = (
  this: object,
  session: Session,
  packet: unknown,
) => unknown
