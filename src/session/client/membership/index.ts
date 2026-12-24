import type { Session } from '../session/index.ts'

/**
 * A group that removes a session on disconnect
 */
export type GroupMembership = {
  /**
   * Takes the session out of the group
   * @param session who disconnected
   */
  remove(session: Session): boolean
}
