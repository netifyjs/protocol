import {
  ConsoleLogger,
  EncoderError,
  type Logger,
  type ShardLink,
} from '@netifyjs/netify'

import type { Protocol } from '../../../protocol/index.ts'
import { ShardSync, type SyncTarget } from '../../../shards/index.ts'
import { RegistryFrame } from '../frame/index.ts'
import type { LocalSessions } from '../local/index.ts'
import type { Presence } from '../presence/index.ts'
import { RemotePresence } from '../remote/index.ts'
import { RegistrySync } from '../sync/index.ts'
import { RegistryTopics } from '../topics/index.ts'

/**
 * Manages ShardLink lifecycle, sync retries and outbound commands for a session registry
 * @class
 */
export class RegistryCluster<U = unknown> implements SyncTarget<Presence> {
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
   * Keeps every shard's sessions in step
   */
  private readonly sync: ShardSync<Presence>

  /**
   * @param link shard link bridging sessions across nodes
   * @param protocol wire protocol for cross-shard direct sends, or null
   * @param topicPrefix shard link topic prefix
   * @param evictDuplicates whether duplicate logins evict prior sessions
   * @param maxSessions most local sessions allowed, 0 for unlimited
   * @param maxIdLength maximum user id length, 0 for unlimited
   * @param local local session store
   * @param logger hears about sessions closed on full send queues
   */
  public constructor(
    link: ShardLink,
    protocol: Protocol | null,
    topicPrefix: string,
    evictDuplicates: boolean,
    maxSessions: number,
    maxIdLength: number,
    local: LocalSessions<U>,
    logger: Logger = new ConsoleLogger(),
  ) {
    this.link = link
    this.protocol = protocol
    this.evictDuplicates = evictDuplicates
    this.local = local
    this.remote = new RemotePresence(maxSessions)
    this.frame = new RegistryFrame(maxIdLength, logger)
    this.topics = new RegistryTopics(topicPrefix)
    this.sync = new ShardSync<Presence>(link, this.topics.sync, this)
    this.reconciler = new RegistrySync<U>(
      link,
      protocol,
      evictDuplicates,
      this.topics.evict,
      local,
      this.remote,
      this.frame,
      this.sync,
      (id: string, online: boolean, clock: number): void => {
        this.announce(id, online, clock)
      },
    )
    link.bytes.on(
      this.topics.data,
      (payload: Uint8Array, from: number): void => {
        if (!this.sync.accepts(from)) return

        this.reconciler.deliverRemote(payload)
      },
    )

    link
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
      .handle(this.topics.sync, (data: unknown, from: number): Presence => {
        if (!this.sync.accepts(from)) {
          return null
        }

        this.reconciler.applySnapshot(from, data)
        return this.local.entries()
      })

    this.sync.start()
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
    if (!this.sync.live) return

    if (
      remoteOwner !== undefined &&
      this.evictDuplicates &&
      this.link.members.has(remoteOwner)
    ) {
      this.link.send(remoteOwner, this.topics.evict, [id, this.link.id, clock])
    }

    if (this.evictDuplicates && this.sync.unsynced.size > 0) {
      for (const shard of this.sync.unsynced) {
        if (shard !== remoteOwner && this.link.members.has(shard)) {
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
    if (!this.sync.hasPeers) return

    this.link.broadcast(this.topics.change, [id, online, clock])
  }

  /**
   * Encodes and sends a packet directly to a remote user over the shard link
   * @param id target user identifier
   * @param packet packet to deliver
   */
  public sendDirect(id: string, packet: object): boolean {
    if (!this.sync.live) return false

    const owner = this.remote.ownerOf(id)
    if (owner !== null) {
      if (!this.link.members.has(owner)) return false

      return this.link.bytes.send(
        owner,
        this.topics.data,
        this.packDirect(id, packet),
      )
    }

    if (this.sync.unsynced.size === 0) return false

    let packed: Uint8Array | null = null
    let relayed = false
    for (const shard of this.sync.unsynced) {
      if (!this.link.members.has(shard)) continue

      packed ??= this.packDirect(id, packet)
      if (this.link.bytes.send(shard, this.topics.data, packed)) relayed = true
    }

    return relayed
  }

  /**
   * Relays a kick command to the remote shard owning a user
   * @param id target user identifier
   * @param reason optional kick reason forwarded to the owning shard
   */
  public sendKick(id: string, reason?: string): boolean {
    if (!this.sync.live) return false

    const owner = this.remote.ownerOf(id)
    if (owner !== null) {
      if (!this.link.members.has(owner)) return false

      return this.link.send(
        owner,
        this.topics.kick,
        reason === undefined ? [id] : [id, reason],
      )
    }

    if (this.sync.unsynced.size === 0) return false

    const payload = reason === undefined ? [id] : [id, reason]
    let relayed = false
    for (const shard of this.sync.unsynced) {
      if (!this.link.members.has(shard)) continue
      if (this.link.send(shard, this.topics.kick, payload)) relayed = true
    }

    return relayed
  }

  /**
   * Detaches shard link hooks, informs peers and clears remote state
   * @param hadLocalSessions whether any local sessions were registered
   */
  public close(hadLocalSessions: boolean): void {
    if (this.sync.hasPeers && hadLocalSessions) {
      this.link.broadcast(this.topics.sessions, [])
    }

    this.sync.close()

    this.link.bytes.off(this.topics.data)
    this.link
      .off(this.topics.sessions)
      .off(this.topics.change)
      .off(this.topics.evict)
      .off(this.topics.kick)
      .unhandle(this.topics.sync)

    this.remote.clear()
    this.frame.clear()
  }

  /**
   * Sessions this shard hosts right now
   */
  public snapshot(): Presence {
    return this.local.entries()
  }

  /**
   * Whether a shard's sessions are known
   * @param shard remote shard id
   */
  public knows(shard: number): boolean {
    return this.remote.hasShard(shard)
  }

  /**
   * Takes a shard's sessions, or leaves it out
   * @param shard remote shard id
   * @param reply its sessions, or null
   */
  public accept(shard: number, reply: Presence): void {
    if (reply === null) this.sync.unsynced.delete(shard)
    else this.reconciler.applySnapshot(shard, reply)
  }

  /**
   * Drops a shard's sessions
   * @param shard remote shard id
   */
  public forget(shard: number): void {
    this.remote.clearShard(shard)
  }

  /**
   * Encodes a packet and packs it with the target user id
   * @param id target user identifier
   * @param packet packet to deliver
   */
  private packDirect(id: string, packet: object): Uint8Array {
    const protocol = this.protocol
    if (protocol === null) {
      throw new Error('Clustered registry requires a protocol')
    }

    const bytes = protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return this.frame.pack(id, bytes)
  }
}
