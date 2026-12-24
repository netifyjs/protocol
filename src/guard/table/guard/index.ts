import type { Session } from '../../../session/client/session/index.ts'
import type { Verdict } from '../verdict/index.ts'

/**
 * A guard as the dispatcher runs it
 */
export type Guard = (session: Session, packet: unknown) => Verdict
