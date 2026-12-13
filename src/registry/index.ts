import { EncoderError, type ShardLink } from '@netifyjs/netify'

import { PacketCodec } from '../codec/index.ts'
import type { GroupMembership, Session } from '../dispatch/session/index.ts'
import type { Protocol } from '../protocol/index.ts'
import { ReliableCodec } from '../reliable/index.ts'

/**
 * Limits, eviction hooks and cluster settings for a session registry
 */
export type SessionRegistryOptions<U = unknown> = {
  /**
   * Wire protocol encoding direct cross-shard packets, required with a link
   */
  readonly protocol?: Protocol

  /**
   * Shard link bridging presence and direct delivery across nodes
   */
  readonly link?: ShardLink

  /**
   * Prefix for shard link topics, 'netify:registry:' by default
   */
  readonly topicPrefix?: string

  /**
   * Whether a new login evicts an existing session with the same id, true by default
   */
  readonly evictDuplicates?: boolean

  /**
   * Callback fired right before an evicted or kicked session is closed
   * @param session session being closed
   * @param id registered user identifier
   * @param reason optional kick reason
   */
  readonly onEvict?: (session: Session<U>, id: string, reason?: string) => void

  /**
   * Most local sessions tracked at once, 0 for unlimited
   */
  readonly maxSessions?: number

  /**
   * Maximum user id length in UTF-16 code units, 256 by default, 0 for unlimited
   */
  readonly maxIdLength?: number
}

/**
 * Logical clock and owning shard identifying a remote registration version
 */
type RegistrationStamp = {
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
 * Cluster-wide online session presence, direct user routing and duplicate-login eviction
 * @class
 */
export class SessionRegistry<U = unknown> {
  /**
   * Default maximum user id length in UTF-16 code units
   */
  public static readonly defaultMaxIdLength: number = 256

  /**
   * Default shard link topic prefix
   */
  public static readonly defaultTopicPrefix: string = 'netify:registry:'

  /**
   * Milliseconds before retrying a shard that did not answer sync
   */
  private static readonly retryDelay: number = 1000

  /**
   * Link error message for a shard with no registry handler
   */
  private static readonly absent: string = 'Topic has no handler'

  /**
   * Safety cap on tracked remote sessions per peer if maxSessions is unlimited
   */
  private static readonly defaultMaxRemoteSessions: number = 65536

  /**
   * Turns user ids into UTF-8 bytes for cross-shard frames
   */
  private static readonly encoder: TextEncoder = new TextEncoder()

  /**
   * Decodes UTF-8 byte ranges straight into strings without allocating subarrays
   */
  private static readonly utf8Slice: (
    this: Uint8Array,
    start: number,
    end: number,
  ) => string = (
    Buffer.prototype as unknown as {
      readonly utf8Slice: (
        this: Uint8Array,
        start: number,
        end: number,
      ) => string
    }
  ).utf8Slice

  /**
   * Shared scratch buffer for small cross-shard frames copied synchronously by ShardLink
   */
  private static readonly frameScratch: Uint8Array = new Uint8Array(4096)

  /**
   * Maximum cached encoded user id headers
   */
  private static readonly headerCacheLimit: number = 512

  /**
   * Optional protocol used for cross-shard direct sends, or null
   */
  private readonly protocol: Protocol | null

  /**
   * Shard link bridging sessions across nodes, or null
   */
  private readonly link: ShardLink | null

  /**
   * Whether duplicate logins evict the prior session
   */
  private readonly evictDuplicates: boolean

  /**
   * Optional callback fired before closing an evicted or kicked session, or null
   */
  private readonly onEvict:
    ((session: Session<U>, id: string, reason?: string) => void) | null

  /**
   * Most local sessions tracked at once, 0 for unlimited
   */
  private readonly maxSessions: number

  /**
   * Maximum user id length, 0 for unlimited
   */
  private readonly maxIdLength: number

  /**
   * Maximum remote user ids tracked per peer shard
   */
  private readonly remoteSessionLimit: number

  /**
   * Link topic carrying a shard's full online user id list
   */
  private readonly sessionsTopic: string

  /**
   * Link topic carrying a single user register or unregister update
   */
  private readonly changeTopic: string

  /**
   * Link topic used to swap online user id lists with another shard
   */
  private readonly syncTopic: string

  /**
   * Link topic carrying duplicate-login eviction commands
   */
  private readonly evictTopic: string

  /**
   * Link topic carrying explicit remote kick commands
   */
  private readonly kickTopic: string

  /**
   * Link topic carrying framed direct packet bytes
   */
  private readonly dataTopic: string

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
   * Online user ids each remote shard currently hosts
   */
  private readonly remoteSessions: Map<number, Set<string>>

  /**
   * Remote registration stamp owning each remote user id
   */
  private readonly remoteById: Map<string, RegistrationStamp>

  /**
   * Remote shards whose session list has not arrived yet
   */
  private readonly unsyncedShards: Set<number>

  /**
   * Shards waiting for a sync retry
   */
  private readonly owed: Set<number>

  /**
   * Monotonic Lamport clock ordering registrations across shards
   */
  private clock: number

  /**
   * Handles a dropped connection to another shard
   */
  private readonly lost: (shard: number) => void

  /**
   * Syncs session lists with a newly joined shard
   */
  private readonly joined: (shard: number) => void

  /**
   * Forgets a shard that left the cluster
   */
  private readonly left: (shard: number) => void

  /**
   * Retry timer for unsynced shards, or null
   */
  private timer: Timer | null

  /**
   * Whether this registry has been closed
   */
  private closed: boolean

  /**
   * Last outbound user id packed into a cross-shard frame
   */
  private lastPackId: string

  /**
   * Cached 4-byte length prefix plus UTF-8 bytes for lastPackId, or null
   */
  private lastPackHeader: Uint8Array | null

  /**
   * Cached 4-byte length prefix plus UTF-8 user id headers keyed by id
   */
  private readonly idHeaders: Map<string, Uint8Array>

  /**
   * Last inbound user id decoded from a remote frame
   */
  private lastRemoteId: string

  /**
   * Raw UTF-8 user id bytes for lastRemoteId, or null
   */
  private lastRemoteBytes: Uint8Array | null

  /**
   * @param protocol optional protocol for cross-shard sends, or null
   * @param link shard link for cross-shard presence, or null
   * @param topicPrefix shard link topic prefix
   * @param evictDuplicates whether duplicate logins evict prior sessions
   * @param onEvict optional callback invoked before eviction close, or null
   * @param maxSessions most local sessions allowed, 0 for unlimited
   * @param maxIdLength maximum user id length, 0 for unlimited
   */
  private constructor(
    protocol: Protocol | null,
    link: ShardLink | null,
    topicPrefix: string,
    evictDuplicates: boolean,
    onEvict:
      ((session: Session<U>, id: string, reason?: string) => void) | null,
    maxSessions: number,
    maxIdLength: number,
  ) {
    this.protocol = protocol
    this.link = link
    this.evictDuplicates = evictDuplicates
    this.onEvict = onEvict
    this.maxSessions = maxSessions
    this.maxIdLength = maxIdLength
    this.remoteSessionLimit =
      maxSessions > 0 ? maxSessions : SessionRegistry.defaultMaxRemoteSessions
    this.sessionsTopic = `${topicPrefix}sessions`
    this.changeTopic = `${topicPrefix}change`
    this.syncTopic = `${topicPrefix}sync`
    this.evictTopic = `${topicPrefix}evict`
    this.kickTopic = `${topicPrefix}kick`
    this.dataTopic = `${topicPrefix}data`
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

        return this.unregister(id, typed)
      },
    }
    this.remoteSessions = new Map<number, Set<string>>()
    this.remoteById = new Map<string, RegistrationStamp>()
    this.unsyncedShards = new Set<number>()
    this.owed = new Set<number>()
    this.clock = 0
    this.timer = null
    this.closed = false
    this.lastPackId = ''
    this.lastPackHeader = null
    this.idHeaders = new Map<string, Uint8Array>()
    this.lastRemoteId = ''
    this.lastRemoteBytes = null
    this.lost = (shard: number): void => {
      if (this.link === null || shard === this.link.id) return

      this.clearRemote(shard)
      if (this.link.has(shard)) this.unsyncedShards.add(shard)

      this.owe(shard)
    }
    this.joined = (shard: number): void => {
      if (this.link === null || shard === this.link.id) return

      if (!this.remoteSessions.has(shard)) this.unsyncedShards.add(shard)

      this.sync(shard)
    }
    this.left = (shard: number): void => {
      this.clearRemote(shard)
      this.unsyncedShards.delete(shard)
      this.owed.delete(shard)
    }

    if (link !== null) {
      link
        .onBytes(this.dataTopic, (payload: Uint8Array): void => {
          this.deliverRemote(payload)
        })
        .on(this.sessionsTopic, (data: unknown, from: number): void => {
          this.setRemoteSessions(from, data)
        })
        .on(this.changeTopic, (data: unknown, from: number): void => {
          this.updateRemoteSession(from, data)
        })
        .on(this.evictTopic, (data: unknown, from: number): void => {
          this.handleRemoteEvict(from, data)
        })
        .on(this.kickTopic, (data: unknown, from: number): void => {
          this.handleRemoteKick(from, data)
        })
        .handle(
          this.syncTopic,
          (data: unknown, from: number): readonly [string, number][] | null => {
            if (this.closed) return null

            this.setRemoteSessions(from, data)
            return this.localEntries()
          },
        )
        .watch(this.lost)
        .onJoin(this.joined)
        .onLeave(this.left)

      for (const shard of link.members) {
        if (shard !== link.id) {
          this.unsyncedShards.add(shard)
          this.sync(shard)
        }
      }
    }
  }

  /**
   * Creates a session registry with optional limits, duplicate eviction and cluster sync
   * @param options protocol, shard link and eviction settings
   */
  public static of<U = unknown>(
    options: SessionRegistryOptions<U> = {},
  ): SessionRegistry<U> {
    const reason = SessionRegistry.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    return new SessionRegistry<U>(
      options.protocol ?? null,
      options.link ?? null,
      options.topicPrefix ?? SessionRegistry.defaultTopicPrefix,
      options.evictDuplicates ?? true,
      options.onEvict ?? null,
      options.maxSessions ?? 0,
      options.maxIdLength ?? SessionRegistry.defaultMaxIdLength,
    )
  }

  /**
   * Local online session count
   */
  public get size(): number {
    return this.byId.size
  }

  /**
   * Total unique online users across local and remote shards
   */
  public get totalOnline(): number {
    return this.byId.size + this.remoteById.size
  }

  /**
   * Registers a live session under a user id, evicting duplicates if enabled
   * @param id non-empty user identifier
   * @param session active session to register
   */
  public register(id: string, session: Session<U>): boolean {
    if (
      this.closed ||
      id.length === 0 ||
      (this.maxIdLength > 0 && id.length > this.maxIdLength) ||
      !session.active
    ) {
      return false
    }

    const existing = this.byId.get(id)
    if (existing === session) return true
    if (existing !== undefined && !this.evictDuplicates) return false
    if (!this.evictDuplicates && this.remoteById.has(id)) return false

    const previousId = this.bySession.get(session)
    if (
      existing === undefined &&
      previousId === undefined &&
      this.maxSessions > 0 &&
      this.byId.size >= this.maxSessions
    ) {
      return false
    }

    if (previousId !== undefined) {
      const previousClock = this.localClocks.get(previousId) ?? this.clock
      this.byId.delete(previousId)
      this.localClocks.delete(previousId)
      this.bySession.delete(session)
      session.untrackGroup(this.membership)
      this.announce(previousId, false, previousClock)
    }

    if (existing !== undefined) {
      this.byId.delete(id)
      this.localClocks.delete(id)
      this.bySession.delete(existing)
      existing.untrackGroup(this.membership)
    }

    const remoteOwner = this.remoteById.get(id)?.shard
    if (remoteOwner !== undefined) {
      this.remoteSessions.get(remoteOwner)?.delete(id)
      this.remoteById.delete(id)
    }

    this.clock += 1
    const registrationClock = this.clock
    this.byId.set(id, session)
    this.localClocks.set(id, registrationClock)
    this.bySession.set(session, id)
    session.trackGroup(this.membership)

    const link = this.link
    if (link?.isOpen === true) {
      if (
        remoteOwner !== undefined &&
        this.evictDuplicates &&
        link.has(remoteOwner)
      ) {
        link.send(remoteOwner, this.evictTopic, [
          id,
          link.id,
          registrationClock,
        ])
      }

      if (this.evictDuplicates && this.unsyncedShards.size > 0) {
        for (const shard of this.unsyncedShards) {
          if (shard !== remoteOwner && link.has(shard)) {
            link.send(shard, this.evictTopic, [id, link.id, registrationClock])
          }
        }
      }

      this.announce(id, true, registrationClock)
    }

    if (existing !== undefined) this.evictSession(existing, id)

    return true
  }

  /**
   * Unregisters a user id if currently held locally, optionally matching a specific session
   * @param id registered user identifier
   * @param session optional session that must match the registered holder
   */
  public unregister(id: string, session?: Session<U>): boolean {
    const existing = this.byId.get(id)
    if (existing === undefined) return false
    if (session !== undefined && existing !== session) return false

    const localClock = this.localClocks.get(id) ?? this.clock
    this.byId.delete(id)
    this.localClocks.delete(id)
    this.bySession.delete(existing)
    existing.untrackGroup(this.membership)
    this.announce(id, false, localClock)
    return true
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
   * Whether a user id is online on this shard or any remote shard
   * @param id user identifier to check
   */
  public isOnline(id: string): boolean {
    return this.byId.has(id) || this.remoteById.has(id)
  }

  /**
   * Owning shard id for an online user, or null
   * @param id user identifier to locate
   */
  public ownerOf(id: string): number | null {
    if (this.byId.has(id)) return this.link?.id ?? 0

    return this.remoteById.get(id)?.shard ?? null
  }

  /**
   * Sends a packet directly to an online user locally or over the shard link
   * @param id target user identifier
   * @param packet packet to deliver
   */
  public sendTo(id: string, packet: object): boolean {
    if (
      id.length === 0 ||
      (this.maxIdLength > 0 && id.length > this.maxIdLength)
    ) {
      return false
    }

    const local = this.byId.get(id)
    if (local !== undefined) {
      if (!local.active) {
        this.unregister(id, local)
        return false
      }

      local.send(packet)
      return true
    }

    const link = this.link
    if (link === null || this.closed || !link.isOpen) return false

    const owner = this.remoteById.get(id)?.shard
    if (owner === undefined || !link.has(owner)) return false

    const protocol = this.protocol
    if (protocol === null) {
      throw new Error('Clustered registry requires a protocol')
    }

    const bytes = protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return link.sendBytes(owner, this.dataTopic, this.packFrame(id, bytes))
  }

  /**
   * Disconnects an online user locally or relays a kick to their owning shard
   * @param id target user identifier
   * @param reason optional kick reason forwarded to the owning shard
   */
  public kick(id: string, reason?: string): boolean {
    if (
      id.length === 0 ||
      (this.maxIdLength > 0 && id.length > this.maxIdLength)
    ) {
      return false
    }

    const local = this.byId.get(id)
    if (local !== undefined) {
      const localClock = this.localClocks.get(id) ?? this.clock
      this.byId.delete(id)
      this.localClocks.delete(id)
      this.bySession.delete(local)
      local.untrackGroup(this.membership)
      this.announce(id, false, localClock)
      this.evictSession(local, id, reason)
      return true
    }

    const link = this.link
    if (link === null || this.closed || !link.isOpen) return false

    const owner = this.remoteById.get(id)?.shard
    if (owner === undefined || !link.has(owner)) return false

    return link.send(
      owner,
      this.kickTopic,
      reason === undefined ? [id] : [id, reason],
    )
  }

  /**
   * Detaches shard link hooks, informs peers and clears local registrations
   */
  public close(): Promise<void> {
    if (this.closed) return Promise.resolve()

    const link = this.link
    if (
      link !== null &&
      link.isOpen &&
      link.members.length >= 2 &&
      this.byId.size > 0
    ) {
      link.broadcast(this.sessionsTopic, [])
    }

    this.closed = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null

    if (link !== null) {
      link
        .offBytes(this.dataTopic)
        .off(this.sessionsTopic)
        .off(this.changeTopic)
        .off(this.evictTopic)
        .off(this.kickTopic)
        .unhandle(this.syncTopic)
        .unwatch(this.lost)
        .offJoin(this.joined)
        .offLeave(this.left)
    }

    for (const session of this.bySession.keys()) {
      session.untrackGroup(this.membership)
    }

    this.byId.clear()
    this.localClocks.clear()
    this.bySession.clear()
    this.remoteSessions.clear()
    this.remoteById.clear()
    this.unsyncedShards.clear()
    this.owed.clear()
    this.idHeaders.clear()
    this.lastPackId = ''
    this.lastPackHeader = null
    this.lastRemoteId = ''
    this.lastRemoteBytes = null
    return Promise.resolve()
  }

  /**
   * Runs the eviction callback and always closes the displaced session
   * @param session displaced session
   * @param id user identifier held by the session
   * @param reason optional kick reason
   */
  private evictSession(session: Session<U>, id: string, reason?: string): void {
    try {
      if (reason === undefined) this.onEvict?.(session, id)
      else this.onEvict?.(session, id, reason)
    } finally {
      void session.close()
    }
  }

  /**
   * Builds wire pairs of every local user id and its registration clock
   */
  private localEntries(): [string, number][] {
    const entries: [string, number][] = []
    for (const id of this.byId.keys()) {
      entries.push([id, this.localClocks.get(id) ?? this.clock])
    }

    return entries
  }

  /**
   * Advances the local logical clock past a remote stamp
   * @param remoteClock logical clock carried by a peer message
   */
  private observeClock(remoteClock: number): void {
    if (remoteClock > this.clock) this.clock = remoteClock
  }

  /**
   * Tells peer shards a local user came online or went offline
   * @param id user identifier
   * @param online whether the user is now registered locally
   * @param clock logical clock of the registration
   */
  private announce(id: string, online: boolean, clock: number): void {
    const link = this.link
    if (
      this.closed ||
      link === null ||
      !link.isOpen ||
      link.members.length < 2
    ) {
      return
    }

    link.broadcast(this.changeTopic, [id, online, clock])
  }

  /**
   * Swaps online user lists with another shard
   * @param shard peer shard id
   */
  private sync(shard: number): void {
    const link = this.link
    if (link === null) return
    if (this.closed || !link.isOpen || shard === link.id || !link.has(shard)) {
      return
    }

    link
      .request<readonly [string, number][] | null>(
        shard,
        this.syncTopic,
        this.localEntries(),
      )
      .then((reply: readonly [string, number][] | null): void => {
        if (this.closed) return
        if (reply === null) {
          this.unsyncedShards.delete(shard)
          return
        }

        this.setRemoteSessions(shard, reply)
      })
      .catch((error: unknown): void => {
        if (this.closed) return

        const absent =
          error instanceof Error && error.message === SessionRegistry.absent
        if (absent) this.unsyncedShards.delete(shard)
        else this.owe(shard)
      })
  }

  /**
   * Schedules a sync retry for a shard that failed to reply
   * @param shard peer shard id
   */
  private owe(shard: number): void {
    const link = this.link
    if (this.closed || link === null || !link.isOpen || !link.has(shard)) return

    this.owed.add(shard)
    if (this.timer !== null) return

    this.timer = setTimeout((): void => {
      this.timer = null
      this.retry()
    }, SessionRegistry.retryDelay)
    this.timer.unref()
  }

  /**
   * Retries sync against every queued shard
   */
  private retry(): void {
    if (this.closed || this.link?.isOpen !== true) return

    const owed = [...this.owed]
    this.owed.clear()
    for (const shard of owed) this.sync(shard)
  }

  /**
   * Replaces a remote shard's tracked user id set and owner index
   * @param shard remote shard id
   * @param data user id list from the remote shard
   */
  private setRemoteSessions(shard: number, data: unknown): void {
    const link = this.link
    if (this.closed || link === null || shard === link.id || !link.has(shard)) {
      return
    }

    if (!Array.isArray(data)) return

    this.clearRemote(shard)
    this.unsyncedShards.delete(shard)

    const next = new Set<string>()
    this.remoteSessions.set(shard, next)

    let displaced:
      { readonly session: Session<U>; readonly id: string }[] | null = null

    for (const entry of data) {
      if (next.size >= this.remoteSessionLimit) break

      let id: unknown
      let remoteClock: number | null
      if (typeof entry === 'string') {
        id = entry
        remoteClock = 0
      } else if (Array.isArray(entry) && entry.length >= 1) {
        id = entry[0]
        remoteClock = SessionRegistry.readClock(entry[1])
      } else {
        continue
      }

      if (!this.isValidRemoteId(id) || remoteClock === null) continue

      this.observeClock(remoteClock)

      const local = this.byId.get(id)
      if (local !== undefined) {
        if (!this.evictDuplicates) continue

        const localClock = this.localClocks.get(id) ?? 0
        if (
          !SessionRegistry.outranks(remoteClock, shard, localClock, link.id)
        ) {
          if (link.isOpen) {
            link.send(shard, this.evictTopic, [id, link.id, localClock])
          }

          continue
        }

        this.byId.delete(id)
        this.localClocks.delete(id)
        this.bySession.delete(local)
        local.untrackGroup(this.membership)
        if (displaced === null) displaced = [{ session: local, id }]
        else displaced.push({ session: local, id })
      }

      const previous = this.remoteById.get(id)
      if (previous !== undefined) {
        if (previous.shard === shard) {
          if (remoteClock > previous.clock) {
            this.remoteById.set(id, { clock: remoteClock, shard })
          }

          continue
        }

        if (
          !SessionRegistry.outranks(
            remoteClock,
            shard,
            previous.clock,
            previous.shard,
          )
        ) {
          continue
        }

        this.remoteSessions.get(previous.shard)?.delete(id)
      }

      next.add(id)
      this.remoteById.set(id, { clock: remoteClock, shard })
    }

    if (displaced !== null) {
      for (const item of displaced) {
        this.evictSession(item.session, item.id)
      }
    }
  }

  /**
   * Removes a remote shard from both presence lookup tables
   * @param shard remote shard id
   */
  private clearRemote(shard: number): void {
    const existing = this.remoteSessions.get(shard)
    if (existing === undefined) return

    for (const id of existing) {
      if (this.remoteById.get(id)?.shard === shard) this.remoteById.delete(id)
    }

    this.remoteSessions.delete(shard)
  }

  /**
   * Records a remote owner by stamp precedence
   * @param shard remote shard id
   * @param id user identifier
   * @param remoteClock logical clock of the remote registration
   */
  private recordRemoteOwner(
    shard: number,
    id: string,
    remoteClock: number,
  ): void {
    const hosted = this.remoteSessions.get(shard)
    if (hosted === undefined) return

    const alreadyHosted = hosted.has(id)
    if (!alreadyHosted && hosted.size >= this.remoteSessionLimit) return

    const existing = this.remoteById.get(id)
    if (existing !== undefined) {
      if (existing.shard === shard) {
        if (remoteClock > existing.clock) {
          this.remoteById.set(id, { clock: remoteClock, shard })
        }

        return
      }

      if (
        !SessionRegistry.outranks(
          remoteClock,
          shard,
          existing.clock,
          existing.shard,
        )
      ) {
        return
      }

      this.remoteSessions.get(existing.shard)?.delete(id)
    }

    hosted.add(id)
    this.remoteById.set(id, { clock: remoteClock, shard })
  }

  /**
   * Applies an incremental remote user online or offline change
   * @param shard remote shard id
   * @param data tuple of user id, online flag and optional clock
   */
  private updateRemoteSession(shard: number, data: unknown): void {
    const link = this.link
    if (this.closed || link === null || shard === link.id || !link.has(shard)) {
      return
    }

    if (!Array.isArray(data) || data.length < 2) return

    const id: unknown = data[0]
    const online: unknown = data[1]
    const remoteClock = SessionRegistry.readClock(data[2])
    if (
      !this.isValidRemoteId(id) ||
      typeof online !== 'boolean' ||
      remoteClock === null
    ) {
      return
    }

    this.observeClock(remoteClock)

    if (!online) {
      const hosted = this.remoteSessions.get(shard)
      if (hosted === undefined) return

      const current = this.remoteById.get(id)
      if (current?.shard === shard && remoteClock < current.clock) {
        return
      }

      if (!hosted.delete(id)) return
      if (current?.shard === shard) this.remoteById.delete(id)

      return
    }

    const local = this.byId.get(id)
    if (local !== undefined) {
      if (!this.evictDuplicates) return

      const localClock = this.localClocks.get(id) ?? 0
      if (!SessionRegistry.outranks(remoteClock, shard, localClock, link.id)) {
        if (link.isOpen) {
          link.send(shard, this.evictTopic, [id, link.id, localClock])
        }

        return
      }

      this.byId.delete(id)
      this.localClocks.delete(id)
      this.bySession.delete(local)
      local.untrackGroup(this.membership)
      this.recordRemoteOwner(shard, id, remoteClock)
      this.evictSession(local, id)
      return
    }

    this.recordRemoteOwner(shard, id, remoteClock)
  }

  /**
   * Evicts a local duplicate session displaced by a winning login on another shard
   * @param from remote shard id claiming ownership
   * @param data tuple of user id, claiming shard id and optional clock
   */
  private handleRemoteEvict(from: number, data: unknown): void {
    const link = this.link
    if (
      this.closed ||
      !this.evictDuplicates ||
      link === null ||
      from === link.id ||
      !link.has(from)
    ) {
      return
    }

    if (!Array.isArray(data) || data.length < 2) return

    const id: unknown = data[0]
    const winner: unknown = data[1]
    const remoteClock = SessionRegistry.readClock(data[2])
    if (
      !this.isValidRemoteId(id) ||
      typeof winner !== 'number' ||
      winner !== from ||
      remoteClock === null
    ) {
      return
    }

    this.observeClock(remoteClock)

    const local = this.byId.get(id)
    if (local === undefined) return

    const localClock = this.localClocks.get(id) ?? 0
    if (!SessionRegistry.outranks(remoteClock, from, localClock, link.id)) {
      if (link.isOpen) {
        link.send(from, this.evictTopic, [id, link.id, localClock])
      }

      return
    }

    this.byId.delete(id)
    this.localClocks.delete(id)
    this.bySession.delete(local)
    local.untrackGroup(this.membership)
    this.recordRemoteOwner(from, id, remoteClock)
    this.evictSession(local, id)
  }

  /**
   * Closes a local session kicked by another shard
   * @param from remote shard id issuing the kick
   * @param data tuple containing the target user id and optional reason
   */
  private handleRemoteKick(from: number, data: unknown): void {
    const link = this.link
    if (this.closed || link === null || from === link.id || !link.has(from)) {
      return
    }

    if (!Array.isArray(data) || data.length < 1) return

    const id: unknown = data[0]
    if (!this.isValidRemoteId(id)) return

    const rawReason: unknown = data.length >= 2 ? data[1] : undefined
    const reason = typeof rawReason === 'string' ? rawReason : undefined

    const local = this.byId.get(id)
    if (local === undefined) return

    const localClock = this.localClocks.get(id) ?? this.clock
    this.byId.delete(id)
    this.localClocks.delete(id)
    this.bySession.delete(local)
    local.untrackGroup(this.membership)
    this.announce(id, false, localClock)
    this.evictSession(local, id, reason)
  }

  /**
   * Delivers a relayed cross-shard packet directly to a local user without decoding
   * @param payload length-prefixed user id followed by encoded packet bytes
   */
  private deliverRemote(payload: Uint8Array): void {
    if (this.closed || this.byId.size === 0 || payload.length < 5) return

    const idLength =
      (((payload[0] ?? 0) << 24) |
        ((payload[1] ?? 0) << 16) |
        ((payload[2] ?? 0) << 8) |
        (payload[3] ?? 0)) >>>
      0
    const bodyStart = 4 + idLength
    if (
      idLength === 0 ||
      (this.maxIdLength > 0 && idLength > 3 * this.maxIdLength) ||
      bodyStart >= payload.length
    ) {
      return
    }

    const id = this.decodeRemoteId(payload, idLength)
    const session = this.byId.get(id)
    if (session?.active !== true) return

    if (id !== this.lastRemoteId || this.lastRemoteBytes === null) {
      this.lastRemoteId = id
      this.lastRemoteBytes = payload.slice(4, bodyStart)
    }

    SessionRegistry.deliverBytes(
      session,
      payload.subarray(bodyStart),
      this.protocol,
    )
  }

  /**
   * Decodes a user id from a cross-shard frame, reusing the last match
   * @param payload incoming cross-shard frame
   * @param idLength byte length of the UTF-8 user id
   */
  private decodeRemoteId(payload: Uint8Array, idLength: number): string {
    const cached = this.lastRemoteBytes
    if (cached !== null && cached.length === idLength) {
      let same = true
      for (let index = 0; index < idLength; index++) {
        if (payload[4 + index] !== cached[index]) {
          same = false
          break
        }
      }

      if (same) return this.lastRemoteId
    }

    return SessionRegistry.utf8Slice.call(payload, 4, 4 + idLength)
  }

  /**
   * Whether a remote user id respects length bounds
   * @param value candidate user id
   */
  private isValidRemoteId(value: unknown): value is string {
    if (typeof value !== 'string' || value.length === 0) return false

    return this.maxIdLength === 0 || value.length <= this.maxIdLength
  }

  /**
   * Returns a cached 4-byte length prefix plus UTF-8 user id header
   * @param id target user identifier
   */
  private headerFor(id: string): Uint8Array {
    if (id === this.lastPackId && this.lastPackHeader !== null) {
      return this.lastPackHeader
    }

    let header = this.idHeaders.get(id)
    if (header === undefined) {
      const encoded = SessionRegistry.encoder.encode(id)
      header = new Uint8Array(4 + encoded.length)
      header[0] = encoded.length >>> 24
      header[1] = (encoded.length >>> 16) & 0xff
      header[2] = (encoded.length >>> 8) & 0xff
      header[3] = encoded.length & 0xff
      header.set(encoded, 4)
      if (this.idHeaders.size >= SessionRegistry.headerCacheLimit) {
        this.idHeaders.clear()
      }

      this.idHeaders.set(id, header)
    }

    this.lastPackId = id
    this.lastPackHeader = header
    return header
  }

  /**
   * Packs a user id and encoded packet into one cross-shard bytes frame
   * @param id target user identifier
   * @param bytes pre-encoded packet bytes
   */
  private packFrame(id: string, bytes: Uint8Array): Uint8Array {
    const header = this.headerFor(id)
    const total = header.length + bytes.length
    if (total <= SessionRegistry.frameScratch.length) {
      const scratch = SessionRegistry.frameScratch
      scratch.set(header, 0)
      scratch.set(bytes, header.length)
      return scratch.subarray(0, total)
    }

    const frame = new Uint8Array(total)
    frame.set(header, 0)
    frame.set(bytes, header.length)
    return frame
  }

  /**
   * Delivers pre-encoded wire bytes onto a stream, WebSocket or reliable UDP session
   * @param session target live session
   * @param bytes pre-encoded wire bytes
   * @param protocol fallback protocol for reliable lane lookup, or null
   */
  private static deliverBytes<U>(
    session: Session<U>,
    bytes: Uint8Array,
    protocol: Protocol | null,
  ): void {
    if (!session.active) return

    const peer = session.peer
    if (peer !== null) {
      const reliable = ReliableCodec.on(session.channel)
      if (reliable === null) return

      let lane = reliable.defaultLane
      const activeProtocol = protocol ?? session.protocol
      if (reliable.hasLanes && activeProtocol !== null) {
        const type = activeProtocol.packetType(bytes)
        if (type !== null) lane = reliable.laneForType(type)
      }

      peer.send(lane, bytes)
      return
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      if (session.directOutbound === codec) {
        const raw = codec.rawFrame(bytes)
        if (raw !== null) {
          session.channel.queueOutbound(raw)
          session.channel.flushDirect()
          return
        }
      }

      session.channel.writeAndFlush(codec.frame(bytes))
      return
    }

    if (codec !== null && session.directOutbound === codec) {
      session.channel.send(bytes)
      return
    }

    session.channel.writeAndFlush(bytes)
  }

  /**
   * Parses an optional logical clock value from a peer payload, or null
   * @param value candidate clock field
   */
  private static readClock(value: unknown): number | null {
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
  private static outranks(
    candidateClock: number,
    candidateShard: number,
    existingClock: number,
    existingShard: number,
  ): boolean {
    if (candidateClock !== existingClock) return candidateClock > existingClock

    return candidateShard > existingShard
  }

  /**
   * Why registry options cannot be used, or null
   * @param options caller configuration
   */
  private static refusal<U>(options: SessionRegistryOptions<U>): string | null {
    if (
      options.maxSessions !== undefined &&
      (!Number.isInteger(options.maxSessions) || options.maxSessions < 0)
    ) {
      return 'Max sessions is invalid'
    }

    if (
      options.maxIdLength !== undefined &&
      (!Number.isInteger(options.maxIdLength) || options.maxIdLength < 0)
    ) {
      return 'Max id length is invalid'
    }

    if (options.link !== undefined && options.protocol === undefined) {
      return 'Clustered registry requires a protocol'
    }

    if (options.topicPrefix?.length === 0) {
      return 'Topic prefix is invalid'
    }

    return null
  }
}
