import type { Session } from '../../client/index.ts'
import type { GroupMembers } from '../members/index.ts'
import type { GroupPayload } from '../payload/index.ts'

/**
 * Sends one encoded packet to every resumable member
 * @class
 */
export class CarriedSender<U = unknown> {
  /**
   * Who's in the group
   */
  private readonly members: GroupMembers<U>

  /**
   * @param members who's in the group
   */
  public constructor(members: GroupMembers<U>) {
    this.members = members
  }

  /**
   * Sends to every resumable member
   * @param payload packet encoded once
   * @param except member to leave out, or null
   */
  public send(payload: GroupPayload, except: Session<U> | null): number {
    return this.deliver(payload, except, null)
  }

  /**
   * Sends to the resumable members a predicate picks
   * @param payload packet encoded once
   * @param predicate picks who gets it
   */
  public sendWhere(
    payload: GroupPayload,
    predicate: (session: Session<U>) => boolean,
  ): void {
    this.deliver(payload, null, predicate)
  }

  /**
   * Sends to whoever is left after the filters
   * @param payload packet encoded once
   * @param except member to leave out, or null
   * @param predicate picks who gets it, or null
   */
  private deliver(
    payload: GroupPayload,
    except: Session<U> | null,
    predicate: ((session: Session<U>) => boolean) | null,
  ): number {
    payload.own()

    let count = 0
    for (const session of this.members.carriedSessions()) {
      if (session === except || !session.active) continue
      if (predicate !== null && !predicate(session)) continue
      if (!this.members.admitsCarried(session)) continue
      if (session.internals.carrier?.deliverShared(payload) === true) count += 1
    }

    return count
  }
}
