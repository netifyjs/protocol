import type { ShardLink } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { RegistryFrame } from '../frame/index.ts'
import type { LocalSessions } from '../local/index.ts'
import { RemotePresence } from '../remote/index.ts'

/**
 * Reconciles inbound cross-shard presence updates, duplicate evictions, kicks and direct frames
 * @class
 */
export class RegistrySync<U = unknown> {
  /**
   * Shard link bridging sessions across nodes
   */
  private readonly link: ShardLink

  /**
   * Optional protocol used for reliable lane lookup on inbound frames, or null
   */
  private readonly protocol: Protocol | null

  /**
   * Whether duplicate logins evict the prior session
   */
  private readonly evictDuplicates: boolean

  /**
   * Link topic carrying duplicate-login eviction commands
   */
  private readonly evictTopic: string

  /**
   * Local session directory synchronised with peers
   */
  private readonly local: LocalSessions<U>

  /**
   * Remote shard presence index and precedence rules
   */
  private readonly remote: RemotePresence

  /**
   * Cross-shard direct frame packer and decoder
   */
  private readonly frame: RegistryFrame

  /**
   * Remote shards whose session list has not arrived yet
   */
  private readonly unsyncedShards: Set<number>

  /**
   * Broadcasts local session availability changes to peer shards
   */
  private readonly onAnnounce: (
    id: string,
    online: boolean,
    clock: number,
  ) => void

  /**
   * Whether inbound handling has been closed
   */
  private closed: boolean

  /**
   * @param link shard link bridging sessions across nodes
   * @param protocol wire protocol for reliable lane lookup, or null
   * @param evictDuplicates whether duplicate logins evict prior sessions
   * @param evictTopic shard link topic for duplicate evictions
   * @param local local session store
   * @param remote remote presence index
   * @param frame cross-shard direct frame codec
   * @param unsyncedShards peer shards awaiting initial sync
   * @param onAnnounce broadcasts local online or offline changes
   */
  public constructor(
    link: ShardLink,
    protocol: Protocol | null,
    evictDuplicates: boolean,
    evictTopic: string,
    local: LocalSessions<U>,
    remote: RemotePresence,
    frame: RegistryFrame,
    unsyncedShards: Set<number>,
    onAnnounce: (id: string, online: boolean, clock: number) => void,
  ) {
    this.link = link
    this.protocol = protocol
    this.evictDuplicates = evictDuplicates
    this.evictTopic = evictTopic
    this.local = local
    this.remote = remote
    this.frame = frame
    this.unsyncedShards = unsyncedShards
    this.onAnnounce = onAnnounce
    this.closed = false
  }

  /**
   * Stops inbound reconciliation after shutdown
   */
  public close(): void {
    this.closed = true
  }

  /**
   * Replaces a remote shard's tracked user id set and owner index
   * @param shard remote shard id
   * @param data user id list from the remote shard
   */
  public applySnapshot(shard: number, data: unknown): void {
    if (this.closed || shard === this.link.id || !this.link.has(shard)) return
    if (!Array.isArray(data)) return

    this.remote.clearShard(shard)
    this.unsyncedShards.delete(shard)
    const next = this.remote.initShard(shard)

    let displacedSessions: Session<U>[] | null = null
    let displacedIds: string[] | null = null

    for (const entry of data) {
      if (next.size >= this.remote.limit) break

      let id: unknown
      let remoteClock: number | null
      if (typeof entry === 'string') {
        id = entry
        remoteClock = 0
      } else if (Array.isArray(entry) && entry.length >= 1) {
        id = entry[0]
        remoteClock = RemotePresence.readClock(entry[1])
      } else {
        continue
      }

      if (!this.local.isValidId(id) || remoteClock === null) continue

      this.local.observeClock(remoteClock)

      const local = this.local.get(id)
      if (local !== null) {
        if (!this.evictDuplicates) continue
        if (!this.yieldLocal(id, shard, remoteClock)) continue

        if (displacedSessions === null || displacedIds === null) {
          displacedSessions = [local]
          displacedIds = [id]
        } else {
          displacedSessions.push(local)
          displacedIds.push(id)
        }
      }

      this.remote.record(shard, id, remoteClock)
    }

    if (displacedSessions !== null && displacedIds !== null) {
      let failure: unknown = null
      let failed = false
      for (let index = 0; index < displacedSessions.length; index++) {
        const session = displacedSessions[index]
        const displacedId = displacedIds[index]
        if (session === undefined || displacedId === undefined) continue

        try {
          this.local.evict(session, displacedId)
        } catch (error) {
          if (!failed) {
            failure = error
            failed = true
          }
        }
      }

      if (failed) throw failure
    }
  }

  /**
   * Applies an incremental remote user online or offline change
   * @param shard remote shard id
   * @param data tuple of user id, online flag and optional clock
   */
  public applyChange(shard: number, data: unknown): void {
    if (this.closed || shard === this.link.id || !this.link.has(shard)) return
    if (!Array.isArray(data) || data.length < 2) return

    const id: unknown = data[0]
    const online: unknown = data[1]
    const remoteClock = RemotePresence.readClock(data[2])
    if (
      !this.local.isValidId(id) ||
      typeof online !== 'boolean' ||
      remoteClock === null
    ) {
      return
    }

    this.local.observeClock(remoteClock)

    if (!online) {
      this.remote.removeOffline(shard, id, remoteClock)
      return
    }

    const local = this.local.get(id)
    if (local !== null) {
      if (!this.evictDuplicates) return
      if (!this.yieldLocal(id, shard, remoteClock)) return

      this.remote.record(shard, id, remoteClock)
      this.local.evict(local, id)
      return
    }

    this.remote.record(shard, id, remoteClock)
  }

  /**
   * Evicts a local duplicate session displaced by a winning login on another shard
   * @param from remote shard id claiming ownership
   * @param data tuple of user id, claiming shard id and optional clock
   */
  public applyEvict(from: number, data: unknown): void {
    if (
      this.closed ||
      !this.evictDuplicates ||
      from === this.link.id ||
      !this.link.has(from)
    ) {
      return
    }

    if (!Array.isArray(data) || data.length < 2) return

    const id: unknown = data[0]
    const winner: unknown = data[1]
    const remoteClock = RemotePresence.readClock(data[2])
    if (
      !this.local.isValidId(id) ||
      typeof winner !== 'number' ||
      winner !== from ||
      remoteClock === null
    ) {
      return
    }

    this.local.observeClock(remoteClock)

    const local = this.local.get(id)
    if (local === null) return
    if (!this.yieldLocal(id, from, remoteClock)) return

    this.remote.record(from, id, remoteClock)
    this.local.evict(local, id)
  }

  /**
   * Closes a local session kicked by another shard
   * @param from remote shard id issuing the kick
   * @param data tuple containing the target user id and optional reason
   */
  public applyKick(from: number, data: unknown): void {
    if (this.closed || from === this.link.id || !this.link.has(from)) return
    if (!Array.isArray(data) || data.length < 1) return

    const id: unknown = data[0]
    if (!this.local.isValidId(id)) return

    const rawReason: unknown = data.length >= 2 ? data[1] : undefined
    const reason = typeof rawReason === 'string' ? rawReason : undefined

    const local = this.local.get(id)
    if (local === null) return

    const localClock = this.local.clockOrCurrent(id)
    this.local.detach(id)
    this.onAnnounce(id, false, localClock)
    this.local.evict(local, id, reason)
  }

  /**
   * Delivers a relayed cross-shard packet directly to a local user without decoding
   * @param payload length-prefixed user id followed by encoded packet bytes
   */
  public deliverRemote(payload: Uint8Array): void {
    if (this.closed || this.local.size === 0) return

    const idLength = this.frame.readIdLength(payload)
    if (idLength === 0) return

    const bodyStart = 4 + idLength
    const id = this.frame.decodeId(payload, idLength)
    const session = this.local.get(id)
    if (session?.active !== true) return

    this.frame.cacheRemote(id, payload, bodyStart)
    RegistryFrame.deliverBytes<U>(
      session,
      payload.subarray(bodyStart),
      this.protocol,
    )
  }

  /**
   * Detaches a local duplicate if a remote stamp outranks it, or counter-evicts the peer
   * @param id conflicting user identifier
   * @param shard remote shard id
   * @param remoteClock remote registration clock
   */
  private yieldLocal(id: string, shard: number, remoteClock: number): boolean {
    const localClock = this.local.clockOf(id) ?? 0
    if (
      !RemotePresence.outranks(remoteClock, shard, localClock, this.link.id)
    ) {
      if (this.link.isOpen) {
        this.link.send(shard, this.evictTopic, [id, this.link.id, localClock])
      }

      return false
    }

    this.local.detach(id)
    return true
  }
}
