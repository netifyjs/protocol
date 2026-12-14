import type { Session } from '../../../dispatch/session/client/index.ts'

/**
 * A handler method tied to its instance
 */
export type Handler = (session: Session, packet: unknown) => unknown
