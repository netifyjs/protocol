import {
  EncoderError,
  type RuntimeTimeout,
  type ShardLink,
} from '@netifyjs/netify'

import type { Protocol } from '../../protocol/index.ts'
import { RegistryFrame } from '../frame/index.ts'
import type { LocalSessions } from '../local/index.ts'
import { RemotePresence } from '../remote/index.ts'
import { RegistrySync } from '../sync/index.ts'
import { RegistryTopics } from '../topics/index.ts'

/**
 * Manages ShardLink lifecycle, sync retries and outbound commands for a session registry
 * @class
 */
export class RegistryCluster<U = unknown> {
  /**
   * Milliseconds before retrying a shard that did not answer sync
   */
  private static readonly retryDelay: number = 1000

  /**
   * Link error message for a shard with no registry handler
   */
  private static readonly absent: string = 'Topic has no handler'

  /**
   * Shard link bridging sessions across nodes
   */
  private readonly link: ShardLink

  /**
   * Optional protocol used for cross-shard direct sends, or null
   */
  private readonly protocol: Protocol | null

  /**
   * Whether duplicate logins evict the prior session
   */
  private readonly evictDuplicates: boolean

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
   * Inbound message reconciler for remote cluster traffic
   */
  private readonly reconciler: RegistrySync<U>

  /**
   * Shard link topic names for this registry
   */
  private readonly topics: RegistryTopics

  /**
   * Remote shards whose session list has not arrived yet
   */
  private readonly unsyncedShards: Set<number>

  /**
   * Shards waiting for a sync retry
   */
  private readonly owed: Set<number>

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
  private timer: RuntimeTimeout | null

  /**
   * Whether this cluster bridge has been closed
   */
  private closed: boolean

  /**
   * @param link shard link bridging sessions across nodes
   * @param protocol wire protocol for cross-shard direct sends, or null
   * @param topicPrefix shard link topic prefix
   * @param evictDuplicates whether duplicate logins evict prior sessions
   * @param maxSessions most local sessions allowed, 0 for unlimited
   * @param maxIdLength maximum user id length, 0 for unlimited
   * @param local local session store
   */
  public constructor(
    link: ShardLink,
    protocol: Protocol | null,
    topicPrefix: string,
    evictDuplicates: boolean,
    maxSessions: number,
    maxIdLength: number,
    local: LocalSessions<U>,
  ) {
    this.link = link
    this.protocol = protocol
    this.evictDuplicates = evictDuplicates
    this.local = local
    this.remote = new RemotePresence(maxSessions)
    this.frame = new RegistryFrame(maxIdLength)
    this.topics = new RegistryTopics(topicPrefix)
    this.unsyncedShards = new Set<number>()
    this.owed = new Set<number>()
    this.timer = null
    this.closed = false
    this.reconciler = new RegistrySync<U>(
      link,
      protocol,
      evictDuplicates,
      this.topics.evict,
      local,
      this.remote,
      this.frame,
      this.unsyncedShards,
      (id: string, online: boolean, clock: number): void => {
        this.announce(id, online, clock)
      },
    )
    this.lost = (shard: number): void => {
      if (this.closed || shard === this.link.id) return

      this.remote.clearShard(shard)
      if (this.link.has(shard)) this.unsyncedShards.add(shard)

      this.owe(shard)
    }
    this.joined = (shard: number): void => {
      if (this.closed || shard === this.link.id || !this.link.has(shard)) {
        return
      }

      if (!this.remote.hasShard(shard)) this.unsyncedShards.add(shard)

      this.sync(shard)
    }
    this.left = (shard: number): void => {
      if (this.closed) return

      this.remote.clearShard(shard)
      this.unsyncedShards.delete(shard)
      this.owed.delete(shard)
    }

    link
      .onBytes(this.topics.data, (payload: Uint8Array, from: number): void => {
        if (this.closed || from === this.link.id || !this.link.has(from)) return

        this.reconciler.deliverRemote(payload)
      })
      .on(this.topics.sessions, (data: unknown, from: number): void => {
        this.reconciler.applySnapshot(from, data)
      })
      .on(this.topics.change, (data: unknown, from: number): void => {
        this.reconciler.applyChange(from, data)
      })
      .on(this.topics.evict, (data: unknown, from: number): void => {
        this.reconciler.applyEvict(from, data)
      })
      .on(this.topics.kick, (data: unknown, from: number): void => {
        this.reconciler.applyKick(from, data)
      })
      .handle(
        this.topics.sync,
        (data: unknown, from: number): readonly [string, number][] | null => {
          if (this.closed || from === this.link.id || !this.link.has(from)) {
            return null
          }

          this.reconciler.applySnapshot(from, data)
          return this.local.entries()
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

  /**
   * Local shard id reported by the underlying shard link
   */
  public get shardId(): number {
    return this.link.id
  }

  /**
   * Count of unique remote online users across peer shards
   */
  public get remoteCount(): number {
    return this.remote.size
  }

  /**
   * Whether a user id is tracked on any remote shard
   * @param id user identifier to check
   */
  public hasRemote(id: string): boolean {
    return this.remote.has(id)
  }

  /**
   * Owning remote shard id for a user, or null
   * @param id user identifier to locate
   */
  public remoteOwnerOf(id: string): number | null {
    return this.remote.ownerOf(id)
  }

  /**
   * Removes remote ownership for a user claimed locally and returns the prior shard, or undefined
   * @param id user identifier claimed locally
   */
  public claimRemote(id: string): number | undefined {
    return this.remote.claimLocal(id)
  }

  /**
   * Sends duplicate eviction notices and broadcasts a local registration
   * @param id registered user identifier
   * @param clock logical registration clock
   * @param remoteOwner prior remote shard owning the id, or undefined
   */
  public notifyRegister(
    id: string,
    clock: number,
    remoteOwner: number | undefined,
  ): void {
    if (this.closed || !this.link.isOpen) return

    if (
      remoteOwner !== undefined &&
      this.evictDuplicates &&
      this.link.has(remoteOwner)
    ) {
      this.link.send(remoteOwner, this.topics.evict, [id, this.link.id, clock])
    }

    if (this.evictDuplicates && this.unsyncedShards.size > 0) {
      for (const shard of this.unsyncedShards) {
        if (shard !== remoteOwner && this.link.has(shard)) {
          this.link.send(shard, this.topics.evict, [id, this.link.id, clock])
        }
      }
    }

    this.announce(id, true, clock)
  }

  /**
   * Tells peer shards a local user came online or went offline
   * @param id user identifier
   * @param online whether the user is now registered locally
   * @param clock logical clock of the registration
   */
  public announce(id: string, online: boolean, clock: number): void {
    if (this.closed || !this.link.isOpen || this.link.members.length < 2) return

    this.link.broadcast(this.topics.change, [id, online, clock])
  }

  /**
   * Encodes and sends a packet directly to a remote user over the shard link
   * @param id target user identifier
   * @param packet packet to deliver
   */
  public sendDirect(id: string, packet: object): boolean {
    if (this.closed || !this.link.isOpen) return false

    const owner = this.remote.ownerOf(id)
    if (owner === null || !this.link.has(owner)) return false

    const protocol = this.protocol
    if (protocol === null) {
      throw new Error('Clustered registry requires a protocol')
    }

    const bytes = protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return this.link.sendBytes(
      owner,
      this.topics.data,
      this.frame.pack(id, bytes),
    )
  }

  /**
   * Relays a kick command to the remote shard owning a user
   * @param id target user identifier
   * @param reason optional kick reason forwarded to the owning shard
   */
  public sendKick(id: string, reason?: string): boolean {
    if (this.closed || !this.link.isOpen) return false

    const owner = this.remote.ownerOf(id)
    if (owner === null || !this.link.has(owner)) return false

    return this.link.send(
      owner,
      this.topics.kick,
      reason === undefined ? [id] : [id, reason],
    )
  }

  /**
   * Detaches shard link hooks, informs peers and clears remote state
   * @param hadLocalSessions whether any local sessions were registered
   */
  public close(hadLocalSessions: boolean): void {
    if (this.closed) return

    if (this.link.isOpen && this.link.members.length >= 2 && hadLocalSessions) {
      this.link.broadcast(this.topics.sessions, [])
    }

    this.closed = true
    this.reconciler.close()
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null

    this.link
      .offBytes(this.topics.data)
      .off(this.topics.sessions)
      .off(this.topics.change)
      .off(this.topics.evict)
      .off(this.topics.kick)
      .unhandle(this.topics.sync)
      .unwatch(this.lost)
      .offJoin(this.joined)
      .offLeave(this.left)

    this.remote.clear()
    this.unsyncedShards.clear()
    this.owed.clear()
    this.frame.clear()
  }

  /**
   * Swaps online user lists with another shard
   * @param shard peer shard id
   */
  private sync(shard: number): void {
    if (
      this.closed ||
      !this.link.isOpen ||
      shard === this.link.id ||
      !this.link.has(shard)
    ) {
      return
    }

    this.link
      .request<readonly [string, number][] | null>(
        shard,
        this.topics.sync,
        this.local.entries(),
      )
      .then((reply: readonly [string, number][] | null): void => {
        if (this.closed) return
        if (reply === null) {
          this.unsyncedShards.delete(shard)
          return
        }

        this.reconciler.applySnapshot(shard, reply)
      })
      .catch((error: unknown): void => {
        if (this.closed) return

        const absent =
          error instanceof Error && error.message === RegistryCluster.absent
        if (absent) this.unsyncedShards.delete(shard)
        else this.owe(shard)
      })
  }

  /**
   * Schedules a sync retry for a shard that failed to reply
   * @param shard peer shard id
   */
  private owe(shard: number): void {
    if (this.closed || !this.link.isOpen || !this.link.has(shard)) return

    this.owed.add(shard)
    if (this.timer !== null) return

    this.timer = setTimeout((): void => {
      this.timer = null
      this.retry()
    }, RegistryCluster.retryDelay)
    this.timer.unref()
  }

  /**
   * Retries sync against every queued shard
   */
  private retry(): void {
    if (this.closed || !this.link.isOpen) return

    const owed = [...this.owed]
    this.owed.clear()
    for (const shard of owed) this.sync(shard)
  }
}
