import type { Session } from '../session/index.ts'
import type { GroupMembership } from '../membership/index.ts'

/**
 * Tracks a session's active group memberships and clears them on close
 * @class
 */
export class SessionGroups {
  /**
   * Active groups this session belongs to, or null
   */
  private members: Set<GroupMembership> | null

  /**
   * Whether session close cleanup has been wired
   */
  private closeWired: boolean

  /**
   * Starts with no joined groups
   */
  public constructor() {
    this.members = null
    this.closeWired = false
  }

  /**
   * Registers an active group membership for disconnect cleanup
   * @param session session that joined the group
   * @param group group this session joined
   */
  public track(session: Session, group: GroupMembership): void {
    let members = this.members
    if (members === null) {
      members = new Set<GroupMembership>()
      this.members = members
    }

    members.add(group)
    if (!this.closeWired) {
      this.closeWired = true
      void session.closed.then((): void => {
        const active = this.members
        if (active === null || active.size === 0) return

        this.members = null
        for (const member of active) member.remove(session)
      })
    }
  }

  /**
   * Detaches a group membership after leaving it
   * @param group group this session left
   */
  public untrack(group: GroupMembership): void {
    this.members?.delete(group)
  }
}
