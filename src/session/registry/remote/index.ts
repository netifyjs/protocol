/**
 * Logical clock and owning shard identifying a remote registration version
 */
export type RegistrationStamp = {
  /**
   * Monotonic logical clock assigned on registration
   */
  readonly clock: number

  /**
   * Shard holding the registration
   */
  readonly shard: number
}

/**
 * Remote shard presence tables and Lamport stamp precedence rules
 * @class
 */
export class RemotePresence {
  /**
   * Maximum remote user ids tracked per peer shard
   */
  public readonly limit: number

  /**
   * Online user ids each remote shard currently hosts
   */
  private readonly remoteSessions: Map<number, Set<string>>

  /**
   * Remote registration stamp owning each remote user id
   */
  private readonly remoteById: Map<string, RegistrationStamp>

  /**
   * @param maxSessions local session cap that bounds each shard, 0 for unlimited
   */
  public constructor(maxSessions: number) {
    this.limit = maxSessions > 0 ? maxSessions : Infinity
    this.remoteSessions = new Map<number, Set<string>>()
    this.remoteById = new Map<string, RegistrationStamp>()
  }

  /**
   * Parses an optional logical clock value from a peer payload, or null
   * @param value candidate clock field
   */
  public static readClock(value: unknown): number | null {
    if (value === undefined) return 0
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < 0
    ) {
      return null
    }

    return value
  }

  /**
   * Whether a candidate registration stamp outranks an existing stamp
   * @param candidateClock logical clock of the candidate registration
   * @param candidateShard shard id of the candidate registration
   * @param existingClock logical clock of the incumbent registration
   * @param existingShard shard id of the incumbent registration
   */
  public static outranks(
    candidateClock: number,
    candidateShard: number,
    existingClock: number,
    existingShard: number,
  ): boolean {
    if (candidateClock !== existingClock) return candidateClock > existingClock

    return candidateShard > existingShard
  }

  /**
   * Count of unique remote online users across peer shards
   */
  public get size(): number {
    return this.remoteById.size
  }

  /**
   * Whether a user id is tracked on any remote shard
   * @param id user identifier to check
   */
  public has(id: string): boolean {
    return this.remoteById.has(id)
  }

  /**
   * Whether a peer shard has a tracked session set
   * @param shard remote shard id
   */
  public hasShard(shard: number): boolean {
    return this.remoteSessions.has(shard)
  }

  /**
   * Owning remote shard id for a user, or null
   * @param id user identifier to locate
   */
  public ownerOf(id: string): number | null {
    return this.remoteById.get(id)?.shard ?? null
  }

  /**
   * Replaces a remote shard's tracked set with an empty set
   * @param shard remote shard id
   */
  public initShard(shard: number): void {
    this.remoteSessions.set(shard, new Set<string>())
  }

  /**
   * Removes remote ownership for a user claimed locally and returns the prior shard, or undefined
   * @param id user identifier claimed locally
   */
  public claimLocal(id: string): number | undefined {
    const owner = this.remoteById.get(id)?.shard
    if (owner === undefined) return undefined

    this.remoteSessions.get(owner)?.delete(id)
    this.remoteById.delete(id)
    return owner
  }

  /**
   * Records a remote owner by stamp precedence and says whether it fitted
   * @param shard remote shard id
   * @param id user identifier
   * @param remoteClock logical clock of the remote registration
   */
  public record(shard: number, id: string, remoteClock: number): boolean {
    const hosted = this.remoteSessions.get(shard)
    if (hosted === undefined) return true

    const alreadyHosted = hosted.has(id)
    if (!alreadyHosted && hosted.size >= this.limit) return false

    const existing = this.remoteById.get(id)
    if (existing !== undefined) {
      if (existing.shard === shard) {
        if (remoteClock > existing.clock) {
          this.remoteById.set(id, {
            /**
             * Updated logical clock
             */
            clock: remoteClock,
            /**
             * Owning shard id
             */
            shard,
          })
        }

        return true
      }

      if (
        !RemotePresence.outranks(
          remoteClock,
          shard,
          existing.clock,
          existing.shard,
        )
      ) {
        return true
      }

      this.remoteSessions.get(existing.shard)?.delete(id)
    }

    hosted.add(id)
    this.remoteById.set(id, {
      /**
       * Logical clock of the remote registration
       */
      clock: remoteClock,
      /**
       * Owning shard id
       */
      shard,
    })
    return true
  }

  /**
   * Removes a remote user on an offline update unless superseded by a newer stamp
   * @param shard remote shard id
   * @param id user identifier
   * @param remoteClock logical clock carried by the offline notice
   */
  public removeOffline(shard: number, id: string, remoteClock: number): void {
    const hosted = this.remoteSessions.get(shard)
    if (hosted === undefined) return

    const current = this.remoteById.get(id)
    if (current?.shard === shard && remoteClock < current.clock) return

    if (!hosted.delete(id)) return
    if (current?.shard === shard) this.remoteById.delete(id)
  }

  /**
   * Removes a remote shard from both presence lookup tables
   * @param shard remote shard id
   */
  public clearShard(shard: number): void {
    const existing = this.remoteSessions.get(shard)
    if (existing === undefined) return

    for (const id of existing) {
      if (this.remoteById.get(id)?.shard === shard) this.remoteById.delete(id)
    }

    this.remoteSessions.delete(shard)
  }

  /**
   * Clears all remote presence lookup tables
   */
  public clear(): void {
    this.remoteSessions.clear()
    this.remoteById.clear()
  }
}
