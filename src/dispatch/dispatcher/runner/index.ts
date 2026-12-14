import type { Handler } from '../../../guard/chain/index.ts'
import type { Session } from '../../session/client/index.ts'

/**
 * Runs a pre-composed middleware chain around a matched route handler
 */
export type MiddlewareRunner = (
  bound: Handler,
  session: Session,
  message: object,
  route: string,
) => unknown
