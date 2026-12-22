import { ConsoleLogger, type Logger, type ShardLink } from '@netifyjs/netify'

import type { Session } from '../../../dispatch/session/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { LocalSessions } from '../local/index.ts'
import { RegistryCluster } from '../cluster/index.ts'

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

  /**
   * Hears about sessions closed on full send queues, the console by default
   */
  readonly logger?: Logger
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
   * Whether duplicate logins evict the prior session
   */
  private readonly evictDuplicates: boolean

  /**
   * Local session lookup tables, clocks and eviction runner
   */
  private readonly local: LocalSessions<U>

  /**
   * Cluster presence sync, eviction and direct relay bridge, or null
   */
  private readonly cluster: RegistryCluster<U> | null

  /**
   * Whether this registry has been closed
   */
  private closed: boolean

  /**
   * @param protocol optional protocol for cross-shard sends, or null
   * @param link shard link for cross-shard presence, or null
   * @param topicPrefix shard link topic prefix
   * @param evictDuplicates whether duplicate logins evict prior sessions
   * @param onEvict optional callback invoked before eviction close, or null
   * @param maxSessions most local sessions allowed, 0 for unlimited
   * @param maxIdLength maximum user id length, 0 for unlimited
   * @param logger hears about sessions closed on full send queues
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
    logger: Logger,
  ) {
    this.evictDuplicates = evictDuplicates
    this.closed = false
    this.local = new LocalSessions<U>(
      maxSessions,
      maxIdLength,
      onEvict,
      (id: string, session: Session<U>): boolean =>
        this.unregister(id, session),
    )
    this.cluster =
      link === null
        ? null
        : new RegistryCluster<U>(
            link,
            protocol,
            topicPrefix,
            evictDuplicates,
            maxSessions,
            maxIdLength,
            this.local,
            logger,
          )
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
      options.logger ?? new ConsoleLogger(),
    )
  }

  /**
   * Local online session count
   */
  public get size(): number {
    return this.local.size
  }

  /**
   * Total unique online users across local and remote shards
   */
  public get totalOnline(): number {
    return this.local.size + (this.cluster?.remoteCount ?? 0)
  }

  /**
   * Registers a live session under a user id, evicting duplicates if enabled
   * @param id non-empty user identifier
   * @param session active session to register
   */
  public register(id: string, session: Session<U>): boolean {
    if (
      this.closed ||
      session.address !== null ||
      !this.local.isValidIdLength(id) ||
      !session.active
    ) {
      return false
    }

    const existing = this.local.get(id)
    if (existing === session) return true
    if (existing !== null && !this.evictDuplicates) return false
    if (!this.evictDuplicates && this.cluster?.hasRemote(id) === true) {
      return false
    }

    const previousId = this.local.idOf(session)
    if (existing === null && previousId === null && !this.local.hasCapacity()) {
      return false
    }

    if (previousId !== null) {
      const previousClock = this.local.clockOrCurrent(previousId)
      this.local.detach(previousId)
      this.cluster?.announce(previousId, false, previousClock)
    }

    if (existing !== null) this.local.detach(id)

    const remoteOwner = this.cluster?.claimRemote(id)
    const registrationClock = this.local.bind(id, session)
    this.cluster?.notifyRegister(id, registrationClock, remoteOwner)

    if (existing !== null) this.local.evict(existing, id)

    return true
  }

  /**
   * Unregisters a user id if currently held locally, optionally matching a specific session
   * @param id registered user identifier
   * @param session optional session that must match the registered holder
   */
  public unregister(id: string, session?: Session<U>): boolean {
    const existing = this.local.get(id)
    if (existing === null) return false
    if (session !== undefined && existing !== session) return false

    const localClock = this.local.clockOrCurrent(id)
    this.local.detach(id)
    this.cluster?.announce(id, false, localClock)
    return true
  }

  /**
   * Local session registered under a user id, or null
   * @param id user identifier to look up
   */
  public get(id: string): Session<U> | null {
    return this.local.get(id)
  }

  /**
   * Registered user id for a local session, or null
   * @param session local session to inspect
   */
  public idOf(session: Session<U>): string | null {
    return this.local.idOf(session)
  }

  /**
   * Whether a user id is online on this shard or any remote shard
   * @param id user identifier to check
   */
  public isOnline(id: string): boolean {
    return this.local.has(id) || this.cluster?.hasRemote(id) === true
  }

  /**
   * Owning shard id for an online user, or null
   * @param id user identifier to locate
   */
  public ownerOf(id: string): number | null {
    if (this.local.has(id)) return this.cluster?.shardId ?? 0

    return this.cluster?.remoteOwnerOf(id) ?? null
  }

  /**
   * Sends a packet directly to an online user locally or over the shard link
   * @param id target user identifier
   * @param packet packet to deliver
   */
  public sendTo(id: string, packet: object): boolean {
    if (!this.local.isValidIdLength(id)) return false

    const local = this.local.get(id)
    if (local !== null) {
      if (!local.active) {
        this.unregister(id, local)
        return false
      }

      local.send(packet)
      return true
    }

    if (this.closed || this.cluster === null) return false

    return this.cluster.sendDirect(id, packet)
  }

  /**
   * Disconnects an online user locally or relays a kick to their owning shard
   * @param id target user identifier
   * @param reason optional kick reason forwarded to the owning shard
   */
  public kick(id: string, reason?: string): boolean {
    if (!this.local.isValidIdLength(id)) return false

    const local = this.local.get(id)
    if (local !== null) {
      const localClock = this.local.clockOrCurrent(id)
      this.local.detach(id)
      this.cluster?.announce(id, false, localClock)
      this.local.evict(local, id, reason)
      return true
    }

    if (this.closed || this.cluster === null) return false

    return this.cluster.sendKick(id, reason)
  }

  /**
   * Detaches shard link hooks, informs peers and clears local registrations
   */
  public close(): Promise<void> {
    if (this.closed) return Promise.resolve()

    this.closed = true
    this.cluster?.close(this.local.size > 0)
    this.local.clear()
    return Promise.resolve()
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
