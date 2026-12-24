import type { ShardLink } from '@netifyjs/netify'

import { ShardSync, type SyncTarget } from '../../../shards/index.ts'
import { RoomFrame } from '../frame/index.ts'
import { RemoteRooms } from '../remote/index.ts'
import type { RoomDirectory } from '../room/index.ts'

/**
 * Bridges room membership interest and encoded broadcasts across cluster shards
 * @class
 */
export class RoomSync<U = unknown> implements SyncTarget<
  readonly string[] | null
> {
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
   * Reusable shard target list for cross-shard broadcasts
   */
  private readonly targets: number[]

  /**
   * Keeps every shard's rooms in step
   */
  private readonly sync: ShardSync<readonly string[] | null>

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
    this.sync = new ShardSync<readonly string[] | null>(
      link,
      this.syncTopic,
      this,
    )
    this.dataTopic = `${topicPrefix}data`
    this.targets = []
    link.bytes.on(this.dataTopic, (payload: Uint8Array, from: number): void => {
      if (!this.sync.accepts(from)) return

      this.deliverRemote(payload)
    })

    link
      .on(this.topicsTopic, (data: unknown, from: number): void => {
        if (!this.sync.accepts(from)) return

        this.setRemoteRooms(from, data)
      })
      .on(this.changeTopic, (data: unknown, from: number): void => {
        if (!this.sync.accepts(from)) return

        if (!this.remote.updateShard(from, data)) this.overflow(from)
      })
      .handle(
        this.syncTopic,
        (data: unknown, from: number): readonly string[] | null => {
          if (!this.sync.accepts(from)) return null

          this.setRemoteRooms(from, data)
          return this.directory.names()
        },
      )

    this.sync.start()
  }

  /**
   * Whether any remote or unsynced shard should receive a broadcast for a room
   * @param room target room name
   */
  public hasTargets(room: string): boolean {
    if (!this.sync.live) return false

    return this.remote.hasTargets(room) || this.sync.unsynced.size > 0
  }

  /**
   * Relays pre-encoded bytes to every remote or unsynced shard hosting a room
   * @param room target room name
   * @param bytes pre-encoded packet bytes
   */
  public relay(room: string, bytes: Uint8Array): void {
    if (!this.sync.live) return

    const targets = this.targets
    targets.length = 0
    this.remote.collectTargets(room, targets)

    if (this.sync.unsynced.size > 0) {
      for (const shard of this.sync.unsynced) targets.push(shard)
    }

    if (targets.length === 0) return

    this.link.bytes.relay(targets, this.dataTopic, this.frame.pack(room, bytes))
  }

  /**
   * Tells peer shards a local room became active or empty
   * @param room room name
   * @param joined whether local members are now in the room
   */
  public announce(room: string, joined: boolean): void {
    if (!this.sync.hasPeers) return

    this.link.broadcast(this.changeTopic, [room, joined])
  }

  /**
   * Tells peer shards this shard no longer hosts any rooms
   */
  public announceEmpty(): void {
    if (!this.sync.hasPeers) return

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
    if (this.sync.hasPeers && hadLocalRooms) {
      this.link.broadcast(this.topicsTopic, [])
    }

    this.sync.close()

    this.link.bytes.off(this.dataTopic)
    this.link
      .off(this.topicsTopic)
      .off(this.changeTopic)
      .unhandle(this.syncTopic)

    this.remote.clear()
    this.frame.clearInbound()
  }

  /**
   * Rooms this shard hosts right now
   */
  public snapshot(): readonly string[] {
    return this.directory.names()
  }

  /**
   * Whether a shard's rooms are known
   * @param shard remote shard id
   */
  public knows(shard: number): boolean {
    return this.remote.hasShard(shard)
  }

  /**
   * Takes a shard's rooms, or leaves it out
   * @param shard remote shard id
   * @param reply its rooms, or null
   */
  public accept(shard: number, reply: readonly string[] | null): void {
    if (!Array.isArray(reply)) this.sync.unsynced.delete(shard)
    else this.setRemoteRooms(shard, reply)
  }

  /**
   * Drops a shard's rooms
   * @param shard remote shard id
   */
  public forget(shard: number): void {
    this.remote.clearShard(shard)
  }

  /**
   * Sends every room to a shard with more of them than the limit
   * @param shard remote shard id
   */
  private overflow(shard: number): void {
    this.remote.clearShard(shard)
    this.sync.unsynced.add(shard)
  }

  /**
   * Replaces a remote shard's tracked room list and marks the shard synced
   * @param shard remote shard id
   * @param data room name list from the remote shard
   */
  private setRemoteRooms(shard: number, data: unknown): void {
    if (!this.sync.accepts(shard) || !Array.isArray(data)) return

    if (this.remote.setShard(shard, data)) this.sync.unsynced.delete(shard)
    else this.overflow(shard)
  }

  /**
   * Delivers a cross-shard room broadcast straight to the local room group
   * @param payload length-prefixed room name followed by encoded packet bytes
   */
  private deliverRemote(payload: Uint8Array): void {
    if (this.directory.size === 0) return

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
