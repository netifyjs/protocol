import type { GroupMembership, Session } from '../dispatch/session/index.ts'
import { PacketGroup } from '../group/index.ts'
import type { Protocol } from '../protocol/index.ts'

/**
 * Limits for a named room manager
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
   * @param protocol optional protocol used for room groups, or null
   * @param maxRooms most active rooms allowed, 0 for unlimited
   * @param maxMembersPerRoom most members per room, 0 for unlimited
   * @param maxRoomsPerSession most rooms per session, 0 for unlimited
   * @param maxNameLength maximum room name length, 0 for unlimited
   */
  private constructor(
    protocol: Protocol | null,
    maxRooms: number,
    maxMembersPerRoom: number,
    maxRoomsPerSession: number,
    maxNameLength: number,
  ) {
    this.protocol = protocol
    this.maxRooms = maxRooms
    this.maxMembersPerRoom = maxMembersPerRoom
    this.maxRoomsPerSession = maxRoomsPerSession
    this.maxNameLength = maxNameLength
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
  }

  /**
   * An empty room manager with optional security caps
   * @param options room capacity limits and optional protocol
   */
  public static of<U = unknown>(
    options: PacketRoomsOptions = {},
  ): PacketRooms<U> {
    const reason = PacketRooms.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    return new PacketRooms<U>(
      options.protocol ?? null,
      options.maxRooms ?? 0,
      options.maxMembersPerRoom ?? 0,
      options.maxRoomsPerSession ?? 0,
      options.maxNameLength ?? PacketRooms.defaultMaxNameLength,
    )
  }

  /**
   * Active room count
   */
  public get size(): number {
    return this.rooms.size
  }

  /**
   * Adds a session to a named room, false if inactive or blocked by a cap
   * @param room non-empty room name
   * @param session member joining the room
   */
  public join(room: string, session: Session<U>): boolean {
    if (room.length === 0) throw new RangeError('Room name is invalid')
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

      group = PacketGroup.of<U>(protocol)
    }

    group.add(session)
    if (existing === undefined) this.rooms.set(room, group)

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
      if (group.size === 0) this.rooms.delete(room)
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
      if (group.size === 0) this.rooms.delete(room)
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
   * Encodes a packet once and broadcasts it to a room
   * @param room target room name
   * @param packet packet to broadcast
   * @param options optional member to leave out
   */
  public send(
    room: string,
    packet: object,
    options?: RoomSendOptions<U>,
  ): void {
    const group = this.rooms.get(room)
    if (group === undefined) return

    group.send(packet, options?.except ?? null)
  }

  /**
   * Encodes a packet once and broadcasts it to room members matching a predicate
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
    for (const [session, joined] of this.memberships) {
      session.untrackGroup(this.membership)
      for (const room of joined) {
        this.rooms.get(room)?.remove(session)
      }
    }

    this.rooms.clear()
    this.memberships.clear()
  }

  /**
   * Why room options cannot be used, or null
   * @param options capacity limits to validate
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

    return null
  }
}
