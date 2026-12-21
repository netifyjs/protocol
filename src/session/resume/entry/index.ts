import type { Session } from '../../../dispatch/session/index.ts'
import { ReplayRing } from '../ring/index.ts'

/**
 * Tracked state for an active or parked resumable session
 * @class
 */
export class ResumeEntry<U = unknown> {
  /**
   * Unique opaque session identifier
   */
  public readonly id: string

  /**
   * Current rotation nonce bound to the active token
   */
  public nonce: string

  /**
   * Currently attached live session, or null
   */
  public session: Session<U> | null

  /**
   * Snapshot of the user captured on detach, or null
   */
  public user: U | null

  /**
   * Bounded outbound replay buffer for this session
   */
  public readonly ring: ReplayRing

  /**
   * Monotonic expiry timestamp in ms, or Infinity while active
   */
  public expiresAt: number

  /**
   * @param id opaque session identifier
   * @param nonce active token nonce
   * @param session bound live session
   */
  public constructor(id: string, nonce: string, session: Session<U>) {
    this.id = id
    this.nonce = nonce
    this.session = session
    this.user = session.user
    this.ring = new ReplayRing()
    this.expiresAt = Number.POSITIVE_INFINITY
  }
}
