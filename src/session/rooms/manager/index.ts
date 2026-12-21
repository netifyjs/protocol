import {
  EncoderError,
  SlowConsumerGuard,
  type ShardLink,
  type SlowConsumerOptions,
} from '@netifyjs/netify'

import type { Session } from '../../../dispatch/session/index.ts'
import type { PacketGroup, PacketGroupOptions } from '../../group/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { RoomDirectory } from '../room/index.ts'
import { RoomSync } from '../sync/index.ts'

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
   * Optional protocol used to encode cross-shard broadcasts, or null
   */
  private readonly protocol: Protocol | null

  /**
   * Maximum room name length, 0 for unlimited
   */
  private readonly maxNameLength: number

  /**
   * Local room groups, memberships and capacity limits
   */
  private readonly directory: RoomDirectory<U>

  /**
   * Cluster interest sync and broadcast relay, or null
   */
  private readonly sync: RoomSync<U> | null

  /**
   * Whether this room manager has been closed
   */
  private closed: boolean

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
    this.maxNameLength = maxNameLength
    this.closed = false
    this.directory = new RoomDirectory<U>(
      protocol,
      maxRooms,
      maxMembersPerRoom,
      maxRoomsPerSession,
      maxNameLength,
      groupOptions,
      (room: string, joined: boolean): void => {
        this.sync?.announce(room, joined)
      },
    )
    this.sync =
      link === null
        ? null
        : new RoomSync<U>(
            link,
            topicPrefix,
            maxRooms,
            maxNameLength,
            this.directory,
          )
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
    return this.directory.size
  }

  /**
   * Packets dropped for unwritable members across all rooms
   */
  public get dropped(): number {
    return this.directory.dropped
  }

  /**
   * Members closed for being unwritable across all rooms
   */
  public get closedSlow(): number {
    return this.directory.closedSlow
  }

  /**
   * Adds a session to a named room, false if inactive or blocked by a cap
   * @param room non-empty room name
   * @param session member joining the room
   */
  public join(room: string, session: Session<U>): boolean {
    if (room.length === 0) throw new RangeError('Room name is invalid')
    if (this.closed) return false

    return this.directory.join(room, session)
  }

  /**
   * Removes a session from a room, deleting the room if it becomes empty
   * @param room room name to leave
   * @param session member leaving the room
   */
  public leave(room: string, session: Session<U>): boolean {
    return this.directory.leave(room, session)
  }

  /**
   * Removes a session from every room it belongs to, returning how many were left
   * @param session member leaving all rooms
   */
  public leaveAll(session: Session<U>): number {
    return this.directory.leaveAll(session)
  }

  /**
   * Whether a session belongs to a room
   * @param room room name to check
   * @param session member to look for
   */
  public has(room: string, session: Session<U>): boolean {
    return this.directory.has(room, session)
  }

  /**
   * Room names a session currently belongs to
   * @param session member to inspect
   */
  public of(session: Session<U>): readonly string[] {
    return this.directory.of(session)
  }

  /**
   * Underlying group for an active room, or null
   * @param room room name to look up
   */
  public group(room: string): PacketGroup<U> | null {
    return this.directory.group(room)
  }

  /**
   * Member count in a room, 0 if absent
   * @param room room name to measure
   */
  public count(room: string): number {
    return this.directory.count(room)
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

    const group = this.directory.group(room)
    const except = options?.except ?? null
    const sync = this.sync
    if (sync === null) {
      if (group === null) return

      group.send(packet, except)
      return
    }

    const hasRemote = !this.closed && sync.hasTargets(room)
    const hasLocal =
      group !== null &&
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

    sync.relay(room, bytes)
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
    const group = this.directory.group(room)
    if (group === null) return

    group.sendWhere(packet, predicate)
  }

  /**
   * Empties every room and clears all tracked memberships
   */
  public clear(): void {
    const hadRooms = this.directory.clear()
    this.sync?.clearOutboundCache()
    if (hadRooms) this.sync?.announceEmpty()
  }

  /**
   * Detaches shard link hooks, informs peers and empties every local room
   */
  public close(): Promise<void> {
    if (this.closed) return Promise.resolve()

    this.closed = true
    this.sync?.close(this.directory.size > 0)
    this.clear()
    return Promise.resolve()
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
