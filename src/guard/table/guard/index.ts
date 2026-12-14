import type { Session } from '../../../dispatch/session/client/index.ts'
import type { Verdict } from '../verdict/index.ts'

/**
 * A guard as the dispatcher runs it
 */
export type Guard = (session: Session, packet: unknown) => Verdict
