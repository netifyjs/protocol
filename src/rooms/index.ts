import {
  EncoderError,
  SlowConsumerGuard,
  type ShardLink,
  type SlowConsumerOptions,
} from '@netifyjs/netify'

import type { GroupMembership, Session } from '../dispatch/session/index.ts'
import { PacketGroup, type PacketGroupOptions } from '../group/index.ts'
import type { Protocol } from '../protocol/index.ts'

/**
 * Limits and cluster settings for a named room manager
 */
export type PacketRoomsOptions = {
  /**
   * Protocol encoding room broadcasts, taken from joining sessions by default
   */
  readonly protocol?: Protocol

  /**
   * Most active rooms allowed at once, 0 for unlimited
   */
  readonly maxRooms?: number

  /**
   * Most members allowed in a single room, 0 for unlimited
   */
  readonly maxMembersPerRoom?: number

  /**
   * Most rooms a single session may belong to, 0 for unlimited
   */
  readonly maxRoomsPerSession?: number

  /**
   * Maximum room name length in UTF-16 code units, 256 by default, 0 for unlimited
   */
  readonly maxNameLength?: number

  /**
   * Backpressure policy applied to every room group
   */
  readonly slowConsumer?: SlowConsumerOptions

  /**
   * Shard link bridging rooms across cluster nodes
   */
  readonly link?: ShardLink

  /**
   * Prefix for shard link topics, 'netify:rooms:' by default
   */
  readonly topicPrefix?: string
}

/**
 * Options for broadcasting a packet to a room
 */
export type RoomSendOptions<U = unknown> = {
  /**
   * Member to skip during the broadcast
   */
  readonly except?: Session<U>
}

/**
 * Named rooms backed by PacketGroup instances with automatic disconnect cleanup
 * @class
 */
export class PacketRooms<U = unknown> {
  /**
   * Default maximum room name length in UTF-16 code units
   */
  public static readonly defaultMaxNameLength: number = 256

  /**
   * Default shard link topic prefix
   */
  public static readonly defaultTopicPrefix: string = 'netify:rooms:'

  /**
   * Milliseconds before retrying a shard that did not answer sync
   */
  private static readonly retryDelay: number = 1000

  /**
   * Link error message for a shard with no room handler
   */
  private static readonly absent: string = 'Topic has no handler'

  /**
   * Safety cap on tracked remote rooms per peer if maxRooms is unlimited
   */
  private static readonly defaultMaxRemoteRooms: number = 65536

  /**
   * Turns room names into UTF-8 bytes for cross-shard frames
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
   * Maximum cached encoded room headers
   */
  private static readonly headerCacheLimit: number = 512

  /**
   * Optional protocol used to construct room groups, or null
   */
  private readonly protocol: Protocol | null

  /**
   * Most active rooms allowed at once, 0 for unlimited
   */
  private readonly maxRooms: number

  /**
   * Most members allowed per room, 0 for unlimited
   */
  private readonly maxMembersPerRoom: number

  /**
   * Most rooms allowed per session, 0 for unlimited
   */
  private readonly maxRoomsPerSession: number

  /**
   * Maximum room name length, 0 for unlimited
   */
  private readonly maxNameLength: number

  /**
   * Maximum remote room names tracked per peer shard
   */
  private readonly remoteRoomLimit: number

  /**
   * Shared options passed to each created room group, or undefined
   */
  private readonly groupOptions: PacketGroupOptions | undefined

  /**
   * Shard link bridging rooms across nodes, or null
   */
  private readonly link: ShardLink | null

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
   * Active rooms keyed by name
   */
  private readonly rooms: Map<string, PacketGroup<U>>

  /**
   * Joined room names keyed by session
   */
  private readonly memberships: Map<Session<U>, Set<string>>

  /**
   * Disconnect hook shared across sessions belonging to this manager
   */
  private readonly membership: GroupMembership

  /**
   * Room names each remote shard currently hosts
   */
  private readonly remoteRooms: Map<number, Set<string>>

  /**
   * Remote shards hosting each room name
   */
  private readonly remoteByRoom: Map<string, Set<number>>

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
  private timer: Timer | null

  /**
   * Whether this room manager has been closed
   */
  private closed: boolean

  /**
   * Dropped packets accumulated from retired rooms
   */
  private retiredDropped: number

  /**
   * Slow closes accumulated from retired rooms
   */
  private retiredClosedSlow: number

  /**
   * Last outbound room name packed into a cross-shard frame
   */
  private lastPackRoom: string

  /**
   * Cached 4-byte length prefix plus UTF-8 bytes for lastPackRoom, or null
   */
  private lastPackHeader: Uint8Array | null

  /**
   * Cached 4-byte length prefix plus UTF-8 room headers keyed by room name
   */
  private readonly roomHeaders: Map<string, Uint8Array>

  /**
   * Last inbound room name decoded from a remote frame
   */
  private lastRemoteRoom: string

  /**
   * Raw UTF-8 room bytes for lastRemoteRoom, or null
   */
  private lastRemoteBytes: Uint8Array | null

  /**
   * @param protocol optional protocol used for room groups, or null
   * @param maxRooms most active rooms allowed, 0 for unlimited
   * @param maxMembersPerRoom most members per room, 0 for unlimited
   * @param maxRoomsPerSession most rooms per session, 0 for unlimited
   * @param maxNameLength maximum room name length, 0 for unlimited
   * @param groupOptions shared group options, or undefined
   * @param link shard link for cross-shard rooms, or null
   * @param topicPrefix shard link topic prefix
   */
  private constructor(
    protocol: Protocol | null,
    maxRooms: number,
    maxMembersPerRoom: number,
    maxRoomsPerSession: number,
    maxNameLength: number,
    groupOptions: PacketGroupOptions | undefined,
    link: ShardLink | null,
    topicPrefix: string,
  ) {
    this.protocol = protocol
    this.maxRooms = maxRooms
    this.maxMembersPerRoom = maxMembersPerRoom
    this.maxRoomsPerSession = maxRoomsPerSession
    this.maxNameLength = maxNameLength
    this.remoteRoomLimit =
      maxRooms > 0 ? maxRooms : PacketRooms.defaultMaxRemoteRooms
    this.groupOptions = groupOptions
    this.link = link
    this.topicsTopic = `${topicPrefix}topics`
    this.changeTopic = `${topicPrefix}topic`
    this.syncTopic = `${topicPrefix}sync`
    this.dataTopic = `${topicPrefix}data`
    this.rooms = new Map<string, PacketGroup<U>>()
    this.memberships = new Map<Session<U>, Set<string>>()
    this.membership = {
      /**
       * Removes a disconnected session from every room it belonged to
       * @param session who disconnected
       */
      remove: (session: Session): boolean =>
        this.leaveAll(session as Session<U>) > 0,
    }
    this.remoteRooms = new Map<number, Set<string>>()
    this.remoteByRoom = new Map<string, Set<number>>()
    this.unsyncedShards = new Set<number>()
    this.owed = new Set<number>()
    this.targets = []
    this.timer = null
    this.closed = false
    this.retiredDropped = 0
    this.retiredClosedSlow = 0
    this.lastPackRoom = ''
    this.lastPackHeader = null
    this.roomHeaders = new Map<string, Uint8Array>()
    this.lastRemoteRoom = ''
    this.lastRemoteBytes = null
    this.lost = (shard: number): void => {
      this.clearRemote(shard)
      if (
        this.link !== null &&
        shard !== this.link.id &&
        this.link.has(shard)
      ) {
        this.unsyncedShards.add(shard)
      }

      this.owe(shard)
    }
    this.joined = (shard: number): void => {
      if (
        this.link !== null &&
        shard !== this.link.id &&
        !this.remoteRooms.has(shard)
      ) {
        this.unsyncedShards.add(shard)
      }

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
        .on(this.topicsTopic, (data: unknown, from: number): void => {
          this.setRemoteRooms(from, data)
        })
        .on(this.changeTopic, (data: unknown, from: number): void => {
          this.updateRemoteRoom(from, data)
        })
        .handle(this.syncTopic, (data: unknown, from: number): boolean => {
          if (this.closed) return false

          this.setRemoteRooms(from, data)
          link.send(from, this.topicsTopic, [...this.rooms.keys()])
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
  }

  /**
   * An empty room manager with optional security caps and shard clustering
   * @param options room capacity limits, slow-consumer policy and shard link
   */
  public static of<U = unknown>(
    options: PacketRoomsOptions = {},
  ): PacketRooms<U> {
    const reason = PacketRooms.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    const slowConsumer = options.slowConsumer
    if (slowConsumer !== undefined) SlowConsumerGuard.from(slowConsumer)

    const groupOptions: PacketGroupOptions | undefined =
      slowConsumer === undefined
        ? undefined
        : {
            /**
             * Backpressure policy for unwritable room members
             */
            slowConsumer,
          }

    return new PacketRooms<U>(
      options.protocol ?? null,
      options.maxRooms ?? 0,
      options.maxMembersPerRoom ?? 0,
      options.maxRoomsPerSession ?? 0,
      options.maxNameLength ?? PacketRooms.defaultMaxNameLength,
      groupOptions,
      options.link ?? null,
      options.topicPrefix ?? PacketRooms.defaultTopicPrefix,
    )
  }

  /**
   * Active room count
   */
  public get size(): number {
    return this.rooms.size
  }

  /**
   * Packets dropped for unwritable members across all rooms
   */
  public get dropped(): number {
    let total = this.retiredDropped
    for (const group of this.rooms.values()) total += group.dropped

    return total
  }

  /**
   * Members closed for being unwritable across all rooms
   */
  public get closedSlow(): number {
    let total = this.retiredClosedSlow
    for (const group of this.rooms.values()) total += group.closedSlow

    return total
  }

  /**
   * Adds a session to a named room, false if inactive or blocked by a cap
   * @param room non-empty room name
   * @param session member joining the room
   */
  public join(room: string, session: Session<U>): boolean {
    if (room.length === 0) throw new RangeError('Room name is invalid')
    if (this.closed) return false
    if (this.maxNameLength > 0 && room.length > this.maxNameLength) return false
    if (!session.active) return false

    const existing = this.rooms.get(room)
    if (existing?.has(session) === true) return true

    if (
      existing === undefined &&
      this.maxRooms > 0 &&
      this.rooms.size >= this.maxRooms
    ) {
      return false
    }

    if (
      this.maxMembersPerRoom > 0 &&
      (existing?.size ?? 0) >= this.maxMembersPerRoom
    ) {
      return false
    }

    const joined = this.memberships.get(session)
    if (
      this.maxRoomsPerSession > 0 &&
      (joined?.size ?? 0) >= this.maxRoomsPerSession
    ) {
      return false
    }

    let group = existing
    if (group === undefined) {
      const protocol = this.protocol ?? session.protocol
      if (protocol === null) throw new Error('Session has no protocol')

      group = PacketGroup.of<U>(protocol, this.groupOptions)
    }

    group.add(session)
    if (existing === undefined) {
      this.rooms.set(room, group)
      this.announce(room, true)
    }

    if (joined !== undefined) {
      joined.add(room)
    } else {
      this.memberships.set(session, new Set<string>([room]))
      session.trackGroup(this.membership)
    }

    return true
  }

  /**
   * Removes a session from a room, deleting the room if it becomes empty
   * @param room room name to leave
   * @param session member leaving the room
   */
  public leave(room: string, session: Session<U>): boolean {
    const joined = this.memberships.get(session)
    if (joined?.delete(room) !== true) return false

    if (joined.size === 0) {
      this.memberships.delete(session)
      session.untrackGroup(this.membership)
    }

    const group = this.rooms.get(room)
    if (group !== undefined) {
      group.remove(session)
      if (group.size === 0) this.retireRoom(room, group)
    }

    return true
  }

  /**
   * Removes a session from every room it belongs to, returning how many were left
   * @param session member leaving all rooms
   */
  public leaveAll(session: Session<U>): number {
    const joined = this.memberships.get(session)
    if (joined === undefined) return 0

    this.memberships.delete(session)
    session.untrackGroup(this.membership)
    let left = 0

    for (const room of joined) {
      left += 1
      const group = this.rooms.get(room)
      if (group === undefined) continue

      group.remove(session)
      if (group.size === 0) this.retireRoom(room, group)
    }

    return left
  }

  /**
   * Whether a session belongs to a room
   * @param room room name to check
   * @param session member to look for
   */
  public has(room: string, session: Session<U>): boolean {
    return this.rooms.get(room)?.has(session) === true
  }

  /**
   * Room names a session currently belongs to
   * @param session member to inspect
   */
  public of(session: Session<U>): readonly string[] {
    const joined = this.memberships.get(session)
    return joined === undefined ? [] : [...joined]
  }

  /**
   * Underlying group for an active room, or null
   * @param room room name to look up
   */
  public group(room: string): PacketGroup<U> | null {
    return this.rooms.get(room) ?? null
  }

  /**
   * Member count in a room, 0 if absent
   * @param room room name to measure
   */
  public count(room: string): number {
    return this.rooms.get(room)?.size ?? 0
  }

  /**
   * Encodes a packet once and broadcasts it to a room across local and remote shards
   * @param room target room name
   * @param packet packet to broadcast
   * @param options optional member to leave out
   */
  public send(
    room: string,
    packet: object,
    options?: RoomSendOptions<U>,
  ): void {
    if (
      room.length === 0 ||
      (this.maxNameLength > 0 && room.length > this.maxNameLength)
    ) {
      return
    }

    const group = this.rooms.get(room)
    const except = options?.except ?? null
    const link = this.link
    if (link === null) {
      if (group === undefined) return

      group.send(packet, except)
      return
    }

    const remote = this.remoteByRoom.get(room)
    const hasRemote =
      !this.closed &&
      link.isOpen &&
      ((remote !== undefined && remote.size > 0) ||
        this.unsyncedShards.size > 0)

    const hasLocal =
      group !== undefined &&
      group.size > 0 &&
      !(group.size === 1 && except !== null && group.has(except))

    if (!hasLocal && !hasRemote) return

    if (!hasRemote) {
      group?.send(packet, except)
      return
    }

    const protocol = this.protocol
    if (protocol === null) throw new Error('Clustered rooms require a protocol')

    const bytes = protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    if (hasLocal) group.sendPreEncoded(packet, bytes, except)

    this.relayRemote(room, bytes)
  }

  /**
   * Encodes a packet once and broadcasts it to local room members matching a predicate
   * @param room target room name
   * @param packet packet to broadcast
   * @param predicate chooses which members receive the packet
   */
  public sendWhere(
    room: string,
    packet: object,
    predicate: (session: Session<U>) => boolean,
  ): void {
    const group = this.rooms.get(room)
    if (group === undefined) return

    group.sendWhere(packet, predicate)
  }

  /**
   * Empties every room and clears all tracked memberships
   */
  public clear(): void {
    const hadRooms = this.rooms.size > 0
    for (const group of this.rooms.values()) {
      this.retiredDropped += group.dropped
      this.retiredClosedSlow += group.closedSlow
    }

    for (const [session, joined] of this.memberships) {
      session.untrackGroup(this.membership)
      for (const room of joined) {
        this.rooms.get(room)?.remove(session)
      }
    }

    this.rooms.clear()
    this.memberships.clear()
    this.roomHeaders.clear()
    this.lastPackRoom = ''
    this.lastPackHeader = null
    if (hadRooms) this.announceEmpty()
  }

  /**
   * Detaches shard link hooks, informs peers and empties every local room
   */
  public close(): Promise<void> {
    if (this.closed) return Promise.resolve()

    const link = this.link
    if (
      link !== null &&
      link.isOpen &&
      link.members.length >= 2 &&
      this.rooms.size > 0
    ) {
      link.broadcast(this.topicsTopic, [])
    }

    this.closed = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null

    if (link !== null) {
      link
        .offBytes(this.dataTopic)
        .off(this.topicsTopic)
        .off(this.changeTopic)
        .unhandle(this.syncTopic)
        .unwatch(this.lost)
        .offJoin(this.joined)
        .offLeave(this.left)
    }

    this.remoteRooms.clear()
    this.remoteByRoom.clear()
    this.unsyncedShards.clear()
    this.owed.clear()
    this.lastRemoteRoom = ''
    this.lastRemoteBytes = null
    this.clear()
    return Promise.resolve()
  }

  /**
   * Relays pre-encoded bytes to every remote or unsynced shard hosting a room
   * @param room target room name
   * @param bytes pre-encoded packet bytes
   */
  private relayRemote(room: string, bytes: Uint8Array): void {
    const link = this.link
    if (this.closed || link === null) return
    if (!link.isOpen) return

    const targets = this.targets
    targets.length = 0
    const remote = this.remoteByRoom.get(room)
    if (remote !== undefined) {
      for (const shard of remote) targets.push(shard)
    }

    if (this.unsyncedShards.size > 0) {
      for (const shard of this.unsyncedShards) targets.push(shard)
    }

    if (targets.length === 0) return

    link.relay(targets, this.dataTopic, this.packFrame(room, bytes))
  }

  /**
   * Removes an emptied room, preserves its counts and announces its departure
   * @param room room name to remove
   * @param group emptied room group
   */
  private retireRoom(room: string, group: PacketGroup<U>): void {
    this.retiredDropped += group.dropped
    this.retiredClosedSlow += group.closedSlow
    this.rooms.delete(room)
    this.announce(room, false)
  }

  /**
   * Tells peer shards a local room became active or empty
   * @param room room name
   * @param joined whether local members are now in the room
   */
  private announce(room: string, joined: boolean): void {
    const link = this.link
    if (
      this.closed ||
      link === null ||
      !link.isOpen ||
      link.members.length < 2
    ) {
      return
    }

    link.broadcast(this.changeTopic, [room, joined])
  }

  /**
   * Tells peer shards this shard no longer hosts any rooms
   */
  private announceEmpty(): void {
    const link = this.link
    if (
      this.closed ||
      link === null ||
      !link.isOpen ||
      link.members.length < 2
    ) {
      return
    }

    link.broadcast(this.topicsTopic, [])
  }

  /**
   * Swaps room lists with another shard
   * @param shard peer shard id
   */
  private sync(shard: number): void {
    const link = this.link
    if (link === null) return
    if (this.closed || !link.isOpen) return

    link
      .request<boolean>(shard, this.syncTopic, [...this.rooms.keys()])
      .then((accepted: boolean): void => {
        if (!accepted && !this.closed) this.unsyncedShards.delete(shard)
      })
      .catch((error: unknown): void => {
        const absent =
          error instanceof Error && error.message === PacketRooms.absent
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
    }, PacketRooms.retryDelay)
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
   * Replaces a remote shard's tracked room set and reverse index entries
   * @param shard remote shard id
   * @param data room name list from the remote shard
   */
  private setRemoteRooms(shard: number, data: unknown): void {
    const link = this.link
    if (link === null || shard === link.id || !link.has(shard)) return
    if (!Array.isArray(data)) return

    this.clearRemote(shard)
    this.unsyncedShards.delete(shard)

    const next = new Set<string>()
    for (const entry of data) {
      if (!this.isValidRemoteRoom(entry)) continue
      if (next.size >= this.remoteRoomLimit) break

      next.add(entry)
    }

    this.remoteRooms.set(shard, next)
    for (const room of next) {
      let shards = this.remoteByRoom.get(room)
      if (shards === undefined) {
        shards = new Set<number>()
        this.remoteByRoom.set(room, shards)
      }

      shards.add(shard)
    }
  }

  /**
   * Removes a remote shard from both room lookup tables
   * @param shard remote shard id
   */
  private clearRemote(shard: number): void {
    const existing = this.remoteRooms.get(shard)
    if (existing === undefined) return

    for (const room of existing) {
      const shards = this.remoteByRoom.get(room)
      if (shards !== undefined) {
        shards.delete(shard)
        if (shards.size === 0) this.remoteByRoom.delete(room)
      }
    }

    this.remoteRooms.delete(shard)
  }

  /**
   * Applies an incremental remote room join or leave
   * @param shard remote shard id
   * @param data tuple of room name and joined flag
   */
  private updateRemoteRoom(shard: number, data: unknown): void {
    if (!Array.isArray(data) || data.length < 2) return

    const room: unknown = data[0]
    const joined: unknown = data[1]
    if (!this.isValidRemoteRoom(room) || typeof joined !== 'boolean') return

    const wanted = this.remoteRooms.get(shard)
    if (wanted === undefined) return

    if (joined) {
      if (wanted.has(room) || wanted.size >= this.remoteRoomLimit) return

      wanted.add(room)
      let shards = this.remoteByRoom.get(room)
      if (shards === undefined) {
        shards = new Set<number>()
        this.remoteByRoom.set(room, shards)
      }

      shards.add(shard)
      return
    }

    if (!wanted.delete(room)) return

    const shards = this.remoteByRoom.get(room)
    if (shards !== undefined) {
      shards.delete(shard)
      if (shards.size === 0) this.remoteByRoom.delete(room)
    }
  }

  /**
   * Delivers a cross-shard room broadcast straight to the local room group
   * @param payload length-prefixed room name followed by encoded packet bytes
   */
  private deliverRemote(payload: Uint8Array): void {
    if (this.closed || this.rooms.size === 0 || payload.length < 5) return

    const nameLength =
      (((payload[0] ?? 0) << 24) |
        ((payload[1] ?? 0) << 16) |
        ((payload[2] ?? 0) << 8) |
        (payload[3] ?? 0)) >>>
      0
    const bodyStart = 4 + nameLength
    if (
      nameLength === 0 ||
      (this.maxNameLength > 0 && nameLength > 3 * this.maxNameLength) ||
      bodyStart >= payload.length
    ) {
      return
    }

    const room = this.decodeRemoteRoom(payload, nameLength)
    const group = this.rooms.get(room)
    if (group === undefined) return

    if (room !== this.lastRemoteRoom || this.lastRemoteBytes === null) {
      this.lastRemoteRoom = room
      this.lastRemoteBytes = payload.slice(4, bodyStart)
    }

    group.sendEncoded(payload.subarray(bodyStart))
  }

  /**
   * Decodes a room name from a cross-shard payload, reusing the last match
   * @param payload incoming cross-shard frame
   * @param nameLength byte length of the UTF-8 room name
   */
  private decodeRemoteRoom(payload: Uint8Array, nameLength: number): string {
    const cached = this.lastRemoteBytes
    if (cached !== null && cached.length === nameLength) {
      let same = true
      for (let index = 0; index < nameLength; index++) {
        if (payload[4 + index] !== cached[index]) {
          same = false
          break
        }
      }

      if (same) return this.lastRemoteRoom
    }

    return PacketRooms.utf8Slice.call(payload, 4, 4 + nameLength)
  }

  /**
   * Whether a remote room announcement respects name length limits
   * @param value candidate room name
   */
  private isValidRemoteRoom(value: unknown): value is string {
    if (typeof value !== 'string' || value.length === 0) return false

    return this.maxNameLength === 0 || value.length <= this.maxNameLength
  }

  /**
   * Returns a cached 4-byte length prefix plus UTF-8 room name header
   * @param room target room name
   */
  private headerFor(room: string): Uint8Array {
    if (room === this.lastPackRoom && this.lastPackHeader !== null) {
      return this.lastPackHeader
    }

    let header = this.roomHeaders.get(room)
    if (header === undefined) {
      const name = PacketRooms.encoder.encode(room)
      header = new Uint8Array(4 + name.length)
      header[0] = name.length >>> 24
      header[1] = (name.length >>> 16) & 0xff
      header[2] = (name.length >>> 8) & 0xff
      header[3] = name.length & 0xff
      header.set(name, 4)
      if (this.roomHeaders.size >= PacketRooms.headerCacheLimit) {
        this.roomHeaders.clear()
      }

      this.roomHeaders.set(room, header)
    }

    this.lastPackRoom = room
    this.lastPackHeader = header
    return header
  }

  /**
   * Packs a room name and encoded packet into one cross-shard bytes frame
   * @param room target room name
   * @param bytes pre-encoded packet bytes
   */
  private packFrame(room: string, bytes: Uint8Array): Uint8Array {
    const header = this.headerFor(room)
    const total = header.length + bytes.length
    if (total <= PacketRooms.frameScratch.length) {
      const scratch = PacketRooms.frameScratch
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
   * Why room options cannot be used, or null
   * @param options capacity limits and cluster settings
   */
  private static refusal(options: PacketRoomsOptions): string | null {
    if (
      options.maxRooms !== undefined &&
      (!Number.isInteger(options.maxRooms) || options.maxRooms < 0)
    ) {
      return 'Max rooms is invalid'
    }

    if (
      options.maxMembersPerRoom !== undefined &&
      (!Number.isInteger(options.maxMembersPerRoom) ||
        options.maxMembersPerRoom < 0)
    ) {
      return 'Max members per room is invalid'
    }

    if (
      options.maxRoomsPerSession !== undefined &&
      (!Number.isInteger(options.maxRoomsPerSession) ||
        options.maxRoomsPerSession < 0)
    ) {
      return 'Max rooms per session is invalid'
    }

    if (
      options.maxNameLength !== undefined &&
      (!Number.isInteger(options.maxNameLength) || options.maxNameLength < 0)
    ) {
      return 'Max name length is invalid'
    }

    if (options.link !== undefined && options.protocol === undefined) {
      return 'Clustered rooms require a protocol'
    }

    if (options.topicPrefix?.length === 0) {
      return 'Topic prefix is invalid'
    }

    return null
  }
}
