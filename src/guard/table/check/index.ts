import type { Session } from '../../../session/client/session/index.ts'
import type { Verdict } from '../verdict/index.ts'

/**
 * Looks at a packet before its handler runs
 */
export type GuardCheck<P, U = unknown> = (
  session: Session<U>,
  packet: P,
) => Verdict
