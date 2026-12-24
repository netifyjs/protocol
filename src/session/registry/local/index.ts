import type { GroupMembership, Session } from '../../client/index.ts'

/**
 * Local session tables, reverse lookup, logical clocks and eviction hooks
 * @class
 */
export class LocalSessions<U = unknown> {
  /**
   * Most local sessions tracked at once, 0 for unlimited
   */
  private readonly maxSessions: number

  /**
   * Maximum user id length, 0 for unlimited
   */
  private readonly maxIdLength: number

  /**
   * Optional callback fired before closing an evicted or kicked session, or null
   */
  private readonly onEvict:
    ((session: Session<U>, id: string, reason?: string) => void) | null

  /**
   * Local online sessions keyed by user id
   */
  private readonly byId: Map<string, Session<U>>

  /**
   * Logical registration clocks keyed by local user id
   */
  private readonly localClocks: Map<string, number>

  /**
   * Registered user ids keyed by local session
   */
  private readonly bySession: Map<Session<U>, string>

  /**
   * Disconnect hook shared across sessions registered here
   */
  private readonly membership: GroupMembership

  /**
   * Monotonic Lamport clock ordering registrations across shards
   */
  private clock: number

  /**
   * @param maxSessions most local sessions allowed, 0 for unlimited
   * @param maxIdLength maximum user id length, 0 for unlimited
   * @param onEvict optional callback invoked before eviction close, or null
   * @param onDisconnect callback unbinding a closed session
   */
  public constructor(
    maxSessions: number,
    maxIdLength: number,
    onEvict:
      ((session: Session<U>, id: string, reason?: string) => void) | null,
    onDisconnect: (id: string, session: Session<U>) => boolean,
  ) {
    this.maxSessions = maxSessions
    this.maxIdLength = maxIdLength
    this.onEvict = onEvict
    this.byId = new Map<string, Session<U>>()
    this.localClocks = new Map<string, number>()
    this.bySession = new Map<Session<U>, string>()
    this.membership = {
      /**
       * Unregisters a disconnected session automatically
       * @param session closed session
       */
      remove: (session: Session): boolean => {
        const typed = session as Session<U>
        const id = this.bySession.get(typed)
        if (id === undefined) return false

        return onDisconnect(id, typed)
      },
    }
    this.clock = 0
  }

  /**
   * Local online session count
   */
  public get size(): number {
    return this.byId.size
  }

  /**
   * Whether a user id string respects configured length bounds
   * @param id candidate user identifier
   */
  public isValidIdLength(id: string): boolean {
    if (id.length === 0) return false

    return this.maxIdLength === 0 || id.length <= this.maxIdLength
  }

  /**
   * Whether an unknown remote user id respects configured length bounds
   * @param value candidate user id
   */
  public isValidId(value: unknown): value is string {
    if (typeof value !== 'string') return false

    return this.isValidIdLength(value)
  }

  /**
   * Whether another new local session fits under the configured cap
   */
  public hasCapacity(): boolean {
    return this.maxSessions === 0 || this.byId.size < this.maxSessions
  }

  /**
   * Whether a user id is registered locally
   * @param id user identifier to check
   */
  public has(id: string): boolean {
    return this.byId.has(id)
  }

  /**
   * Local session registered under a user id, or null
   * @param id user identifier to look up
   */
  public get(id: string): Session<U> | null {
    return this.byId.get(id) ?? null
  }

  /**
   * Registered user id for a local session, or null
   * @param session local session to inspect
   */
  public idOf(session: Session<U>): string | null {
    return this.bySession.get(session) ?? null
  }

  /**
   * Recorded registration clock for a local user id, or undefined
   * @param id user identifier to inspect
   */
  public clockOf(id: string): number | undefined {
    return this.localClocks.get(id)
  }

  /**
   * Recorded registration clock for a local user id, falling back to the current clock
   * @param id user identifier to inspect
   */
  public clockOrCurrent(id: string): number {
    return this.localClocks.get(id) ?? this.clock
  }

  /**
   * Advances the local logical clock past a remote stamp
   * @param remoteClock logical clock carried by a peer message
   */
  public observeClock(remoteClock: number): void {
    if (remoteClock > this.clock) this.clock = remoteClock
  }

  /**
   * Binds a session to a user id under the next logical clock
   * @param id user identifier
   * @param session live session to bind
   */
  public bind(id: string, session: Session<U>): number {
    this.clock += 1
    const registrationClock = this.clock
    this.byId.set(id, session)
    this.localClocks.set(id, registrationClock)
    this.bySession.set(session, id)
    session.internals.trackGroup(this.membership)
    return registrationClock
  }

  /**
   * Detaches a local user id from all tables and returns the removed session, or null
   * @param id registered user identifier
   */
  public detach(id: string): Session<U> | null {
    const existing = this.byId.get(id)
    if (existing === undefined) return null

    this.byId.delete(id)
    this.localClocks.delete(id)
    this.bySession.delete(existing)
    existing.internals.untrackGroup(this.membership)
    return existing
  }

  /**
   * Builds wire pairs of every local user id and its registration clock
   */
  public entries(): [string, number][] {
    const entries: [string, number][] = []
    for (const id of this.byId.keys()) {
      entries.push([id, this.localClocks.get(id) ?? this.clock])
    }

    return entries
  }

  /**
   * Runs the eviction callback and always closes the displaced session
   * @param session displaced session
   * @param id user identifier held by the session
   * @param reason optional kick reason
   */
  public evict(session: Session<U>, id: string, reason?: string): void {
    try {
      if (reason === undefined) this.onEvict?.(session, id)
      else this.onEvict?.(session, id, reason)
    } finally {
      void session.close()
    }
  }

  /**
   * Untracks every local session and clears all lookup maps
   */
  public clear(): void {
    for (const session of this.bySession.keys()) {
      session.internals.untrackGroup(this.membership)
    }

    this.byId.clear()
    this.localClocks.clear()
    this.bySession.clear()
  }
}
