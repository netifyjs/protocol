import type { RuntimeTimeout, ShardLink } from '@netifyjs/netify'

import { RoomFrame } from '../frame/index.ts'
import { RemoteRooms } from '../remote/index.ts'
import type { RoomDirectory } from '../room/index.ts'

/**
 * Bridges room membership interest and encoded broadcasts across cluster shards
 * @class
 */
export class RoomSync<U = unknown> {
  /**
   * Milliseconds before retrying a shard that did not answer sync
   */
  private static readonly retryDelay: number = 1000

  /**
   * Link error message for a shard with no room handler
   */
  private static readonly absent: string = 'Topic has no handler'

  /**
   * Shard link bridging rooms across nodes
   */
  private readonly link: ShardLink

  /**
   * Local room directory queried for sync replies and inbound delivery
   */
  private readonly directory: RoomDirectory<U>

  /**
   * Remote shard room interest index
   */
  private readonly remote: RemoteRooms

  /**
   * Frame packer and inbound room name decoder
   */
  private readonly frame: RoomFrame

  /**
   * Link topic carrying a shard's full room list
   */
  private readonly topicsTopic: string

  /**
   * Link topic carrying a single room join or leave
   */
  private readonly changeTopic: string

  /**
   * Link topic used to swap room lists with another shard
   */
  private readonly syncTopic: string

  /**
   * Link topic carrying framed room broadcast bytes
   */
  private readonly dataTopic: string

  /**
   * Remote shards whose room list has not arrived yet
   */
  private readonly unsyncedShards: Set<number>

  /**
   * Shards waiting for a sync retry
   */
  private readonly owed: Set<number>

  /**
   * Reusable shard target list for cross-shard broadcasts
   */
  private readonly targets: number[]

  /**
   * Handles a dropped connection to another shard
   */
  private readonly lost: (shard: number) => void

  /**
   * Syncs room lists with a newly joined shard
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
   * @param link shard link bridging rooms across nodes
   * @param topicPrefix prefix for shard link topics
   * @param maxRooms most active rooms allowed, 0 for unlimited
   * @param maxNameLength maximum room name length, 0 for unlimited
   * @param directory local room directory
   */
  public constructor(
    link: ShardLink,
    topicPrefix: string,
    maxRooms: number,
    maxNameLength: number,
    directory: RoomDirectory<U>,
  ) {
    this.link = link
    this.directory = directory
    this.remote = new RemoteRooms(maxRooms, maxNameLength)
    this.frame = new RoomFrame(maxNameLength)
    this.topicsTopic = `${topicPrefix}topics`
    this.changeTopic = `${topicPrefix}topic`
    this.syncTopic = `${topicPrefix}sync`
    this.dataTopic = `${topicPrefix}data`
    this.unsyncedShards = new Set<number>()
    this.owed = new Set<number>()
    this.targets = []
    this.timer = null
    this.closed = false
    this.lost = (shard: number): void => {
      if (this.closed || shard === this.link.id) return

      this.remote.clearShard(shard)
      if (this.link.has(shard)) {
        this.unsyncedShards.add(shard)
      }

      this.owe(shard)
    }
    this.joined = (shard: number): void => {
      if (this.closed || shard === this.link.id || !this.link.has(shard)) {
        return
      }

      if (!this.remote.hasShard(shard)) {
        this.unsyncedShards.add(shard)
      }

      this.sync(shard)
    }
    this.left = (shard: number): void => {
      if (this.closed) return

      this.remote.clearShard(shard)
      this.unsyncedShards.delete(shard)
      this.owed.delete(shard)
    }

    link
      .onBytes(this.dataTopic, (payload: Uint8Array, from: number): void => {
        if (this.closed || from === this.link.id || !this.link.has(from)) return

        this.deliverRemote(payload)
      })
      .on(this.topicsTopic, (data: unknown, from: number): void => {
        if (this.closed || from === this.link.id || !this.link.has(from)) return

        this.setRemoteRooms(from, data)
      })
      .on(this.changeTopic, (data: unknown, from: number): void => {
        if (this.closed || from === this.link.id || !this.link.has(from)) return

        this.remote.updateShard(from, data)
      })
      .handle(this.syncTopic, (data: unknown, from: number): boolean => {
        if (this.closed || from === this.link.id || !this.link.has(from)) {
          return false
        }

        this.setRemoteRooms(from, data)
        link.send(from, this.topicsTopic, this.directory.names())
        return true
      })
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
   * Whether any remote or unsynced shard should receive a broadcast for a room
   * @param room target room name
   */
  public hasTargets(room: string): boolean {
    if (this.closed || !this.link.isOpen) return false

    return this.remote.hasTargets(room) || this.unsyncedShards.size > 0
  }

  /**
   * Relays pre-encoded bytes to every remote or unsynced shard hosting a room
   * @param room target room name
   * @param bytes pre-encoded packet bytes
   */
  public relay(room: string, bytes: Uint8Array): void {
    if (this.closed || !this.link.isOpen) return

    const targets = this.targets
    targets.length = 0
    this.remote.collectTargets(room, targets)

    if (this.unsyncedShards.size > 0) {
      for (const shard of this.unsyncedShards) targets.push(shard)
    }

    if (targets.length === 0) return

    this.link.relay(targets, this.dataTopic, this.frame.pack(room, bytes))
  }

  /**
   * Tells peer shards a local room became active or empty
   * @param room room name
   * @param joined whether local members are now in the room
   */
  public announce(room: string, joined: boolean): void {
    if (this.closed || !this.link.isOpen || this.link.members.length < 2) return

    this.link.broadcast(this.changeTopic, [room, joined])
  }

  /**
   * Tells peer shards this shard no longer hosts any rooms
   */
  public announceEmpty(): void {
    if (this.closed || !this.link.isOpen || this.link.members.length < 2) return

    this.link.broadcast(this.topicsTopic, [])
  }

  /**
   * Clears cached outbound room headers
   */
  public clearOutboundCache(): void {
    this.frame.clearOutbound()
  }

  /**
   * Detaches shard link hooks, informs peers and drops remote state
   * @param hadLocalRooms whether this shard currently hosts any rooms
   */
  public close(hadLocalRooms: boolean): void {
    if (this.closed) return

    if (this.link.isOpen && this.link.members.length >= 2 && hadLocalRooms) {
      this.link.broadcast(this.topicsTopic, [])
    }

    this.closed = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null

    this.link
      .offBytes(this.dataTopic)
      .off(this.topicsTopic)
      .off(this.changeTopic)
      .unhandle(this.syncTopic)
      .unwatch(this.lost)
      .offJoin(this.joined)
      .offLeave(this.left)

    this.remote.clear()
    this.unsyncedShards.clear()
    this.owed.clear()
    this.frame.clearInbound()
  }

  /**
   * Swaps room lists with another shard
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
      .request<boolean>(shard, this.syncTopic, this.directory.names())
      .then((accepted: boolean): void => {
        if (this.closed) return
        if (!accepted) this.unsyncedShards.delete(shard)
      })
      .catch((error: unknown): void => {
        if (this.closed) return

        const absent =
          error instanceof Error && error.message === RoomSync.absent
        if (absent) this.unsyncedShards.delete(shard)
        else this.owe(shard)
      })
  }

  /**
   * Schedules a sync retry for a shard that failed to reply
   * @param shard peer shard id
   */
  private owe(shard: number): void {
    if (
      this.closed ||
      !this.link.isOpen ||
      shard === this.link.id ||
      !this.link.has(shard)
    ) {
      return
    }

    this.owed.add(shard)
    if (this.timer !== null) return

    this.timer = setTimeout((): void => {
      this.timer = null
      this.retry()
    }, RoomSync.retryDelay)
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

  /**
   * Replaces a remote shard's tracked room list and marks the shard synced
   * @param shard remote shard id
   * @param data room name list from the remote shard
   */
  private setRemoteRooms(shard: number, data: unknown): void {
    if (this.closed || shard === this.link.id || !this.link.has(shard)) return
    if (!Array.isArray(data)) return

    this.unsyncedShards.delete(shard)
    this.remote.setShard(shard, data)
  }

  /**
   * Delivers a cross-shard room broadcast straight to the local room group
   * @param payload length-prefixed room name followed by encoded packet bytes
   */
  private deliverRemote(payload: Uint8Array): void {
    if (this.closed || this.directory.size === 0) return

    const nameLength = this.frame.readNameLength(payload)
    if (nameLength === 0) return

    const bodyStart = 4 + nameLength
    const room = this.frame.decodeName(payload, nameLength)
    const group = this.directory.group(room)
    if (group === null) return

    this.frame.cacheRemote(room, payload, bodyStart)
    group.sendEncoded(payload.subarray(bodyStart))
  }
}
