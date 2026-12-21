import type { Logger } from '@netifyjs/netify'

import type {
  GroupMembership,
  Session,
} from '../../../dispatch/session/index.ts'
import { ResumeEntry } from '../entry/index.ts'
import { ResumeExpiry } from '../expiry/index.ts'

/**
 * Tracks active and parked resumable session entries with disconnect and expiry hooks
 * @class
 */
export class ResumeStore<U = unknown> {
  /**
   * Optional expiry callback, or null
   */
  private readonly onExpire:
    ((user: U | null, sessionId: string) => void) | null

  /**
   * Hears about failed expiry callbacks
   */
  private readonly logger: Logger

  /**
   * Active and parked entries indexed by session identifier
   */
  private readonly byId: Map<string, ResumeEntry<U>>

  /**
   * Currently attached entries indexed by live session
   */
  private readonly bySession: Map<Session<U>, ResumeEntry<U>>

  /**
   * Shared expiry sweeper for parked sessions
   */
  private readonly expiry: ResumeExpiry<U>

  /**
   * Shared disconnect hook detaching live sessions on close
   */
  private readonly membership: GroupMembership

  /**
   * @param onExpire optional callback fired on expiry, or null
   * @param onDisconnect parks a session on close
   * @param logger hears about failed expiry callbacks
   */
  public constructor(
    onExpire: ((user: U | null, sessionId: string) => void) | null,
    onDisconnect: (session: Session<U>) => void,
    logger: Logger,
  ) {
    this.onExpire = onExpire
    this.logger = logger
    this.byId = new Map<string, ResumeEntry<U>>()
    this.bySession = new Map<Session<U>, ResumeEntry<U>>()
    this.expiry = new ResumeExpiry<U>(
      (entry: ResumeEntry<U>): void => {
        this.byId.delete(entry.id)
        entry.ring.clear()
      },
      (entry: ResumeEntry<U>): void => {
        this.notifyExpire(entry)
      },
    )
    this.membership = {
      /**
       * Parks a session automatically on disconnect
       * @param session closed session
       */
      remove: (session: Session): boolean => {
        const typed = session as Session<U>
        if (!this.bySession.has(typed)) return false

        onDisconnect(typed)
        return true
      },
    }
  }

  /**
   * Total tracked sessions across active and parked states
   */
  public get size(): number {
    return this.byId.size
  }

  /**
   * Detached sessions currently waiting for reconnection
   */
  public get parked(): number {
    return this.expiry.count
  }

  /**
   * Looks up an entry by opaque session identifier, or null
   * @param id session identifier
   */
  public forId(id: string): ResumeEntry<U> | null {
    return this.byId.get(id) ?? null
  }

  /**
   * Looks up the active entry bound to a live session, or null
   * @param session live session
   */
  public forSession(session: Session<U>): ResumeEntry<U> | null {
    return this.bySession.get(session) ?? null
  }

  /**
   * Whether a live session is currently tracked
   * @param session live session
   */
  public hasSession(session: Session<U>): boolean {
    return this.bySession.has(session)
  }

  /**
   * Evicts expired parked entries immediately
   */
  public sweep(): void {
    this.expiry.sweep()
  }

  /**
   * Registers a new entry and tracks disconnect cleanup on the live session
   * @param id opaque session identifier
   * @param nonce active rotation nonce
   * @param session live session to bind
   */
  public attach(
    id: string,
    nonce: string,
    session: Session<U>,
  ): ResumeEntry<U> {
    const entry = new ResumeEntry<U>(id, nonce, session)
    this.byId.set(id, entry)
    this.bySession.set(session, entry)
    session.trackGroup(this.membership)
    return entry
  }

  /**
   * Parks a session's user snapshot and replay buffer for later resumption
   * @param session disconnecting session
   * @param ttlMs detached session lifetime in milliseconds
   * @param closed whether the parent manager is already closed
   */
  public detach(session: Session<U>, ttlMs: number, closed: boolean): void {
    const entry = this.bySession.get(session)
    if (entry === undefined) return

    this.bySession.delete(session)
    session.untrackGroup(this.membership)
    entry.user = session.user
    entry.session = null

    if (closed) {
      this.byId.delete(entry.id)
      entry.ring.clear()
      return
    }

    this.expiry.park(entry, performance.now() + ttlMs)
  }

  /**
   * Restores user state and binds a parked entry onto a replacement live session
   * @param entry parked session record
   * @param nextSession replacement live session
   * @param nonce freshly rotated nonce
   */
  public rebind(
    entry: ResumeEntry<U>,
    nextSession: Session<U>,
    nonce: string,
  ): void {
    nextSession.user = entry.user
    entry.nonce = nonce
    entry.session = nextSession
    entry.expiresAt = Number.POSITIVE_INFINITY
    this.expiry.unpark(entry)
    this.bySession.set(nextSession, entry)
    nextSession.trackGroup(this.membership)
  }

  /**
   * Permanently removes a tracked session, disabling resumption
   * @param session logged-out session to forget
   */
  public forget(session: Session<U>): boolean {
    const entry = this.bySession.get(session)
    if (entry === undefined) return false

    this.bySession.delete(session)
    this.byId.delete(entry.id)
    this.expiry.unpark(entry)
    session.untrackGroup(this.membership)
    entry.session = null
    entry.ring.clear()
    return true
  }

  /**
   * Removes an expired parked entry and invokes the expiry hook
   * @param entry expired parked entry
   */
  public expire(entry: ResumeEntry<U>): void {
    this.byId.delete(entry.id)
    entry.ring.clear()
    this.expiry.unpark(entry)
    this.notifyExpire(entry)
  }

  /**
   * Cancels the expiry timer and clears all tracked sessions
   */
  public close(): void {
    this.expiry.close()

    for (const session of this.bySession.keys()) {
      session.untrackGroup(this.membership)
    }

    for (const entry of this.byId.values()) {
      entry.session = null
      entry.ring.clear()
    }

    this.bySession.clear()
    this.byId.clear()
  }

  /**
   * Calls the expiry hook and logs what it throws
   * @param entry expired parked entry
   */
  private notifyExpire(entry: ResumeEntry<U>): void {
    if (this.onExpire === null) return

    try {
      this.onExpire(entry.user, entry.id)
    } catch (err) {
      this.logger.warn({ err }, 'Expiry callback failed')
    }
  }
}
