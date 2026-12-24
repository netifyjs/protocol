import type { GroupMembership, Session } from '../../client/index.ts'
import { PacketGroup, type PacketGroupOptions } from '../../group/index.ts'
import type { Protocol } from '../../../protocol/index.ts'

/**
 * Local named rooms, per-session memberships, capacity caps and retired counts
 * @class
 */
export class RoomDirectory<U = unknown> {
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
   * Shared options passed to each created room group, or undefined
   */
  private readonly groupOptions: PacketGroupOptions | undefined

  /**
   * Notifies cluster sync of local room creation or retirement
   */
  private readonly onChange: (room: string, joined: boolean) => void

  /**
   * Active rooms keyed by name
   */
  private readonly rooms: Map<string, PacketGroup<U>>

  /**
   * Joined room names keyed by session
   */
  private readonly memberships: Map<Session<U>, Set<string>>

  /**
   * Disconnect hook shared across sessions belonging to this directory
   */
  private readonly membership: GroupMembership

  /**
   * Dropped packets accumulated from retired rooms
   */
  private retiredDropped: number

  /**
   * Slow closes accumulated from retired rooms
   */
  private retiredClosedSlow: number

  /**
   * @param protocol optional protocol used for room groups, or null
   * @param maxRooms most active rooms allowed, 0 for unlimited
   * @param maxMembersPerRoom most members per room, 0 for unlimited
   * @param maxRoomsPerSession most rooms per session, 0 for unlimited
   * @param maxNameLength maximum room name length, 0 for unlimited
   * @param groupOptions shared group options, or undefined
   * @param onChange callback invoked as rooms become active or empty
   */
  public constructor(
    protocol: Protocol | null,
    maxRooms: number,
    maxMembersPerRoom: number,
    maxRoomsPerSession: number,
    maxNameLength: number,
    groupOptions: PacketGroupOptions | undefined,
    onChange: (room: string, joined: boolean) => void,
  ) {
    this.protocol = protocol
    this.maxRooms = maxRooms
    this.maxMembersPerRoom = maxMembersPerRoom
    this.maxRoomsPerSession = maxRoomsPerSession
    this.maxNameLength = maxNameLength
    this.groupOptions = groupOptions
    this.onChange = onChange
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
    this.retiredDropped = 0
    this.retiredClosedSlow = 0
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
   * Snapshot of all currently active local room names
   */
  public names(): string[] {
    return [...this.rooms.keys()]
  }

  /**
   * Adds a session to a named room under capacity limits
   * @param room non-empty room name
   * @param session member joining the room
   */
  public join(room: string, session: Session<U>): boolean {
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
      this.onChange(room, true)
    }

    if (joined !== undefined) {
      joined.add(room)
    } else {
      this.memberships.set(session, new Set<string>([room]))
      session.internals.trackGroup(this.membership)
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
      session.internals.untrackGroup(this.membership)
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
    session.internals.untrackGroup(this.membership)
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
   * Empties every room, clears memberships and returns whether any existed
   */
  public clear(): boolean {
    const hadRooms = this.rooms.size > 0
    for (const group of this.rooms.values()) {
      this.retiredDropped += group.dropped
      this.retiredClosedSlow += group.closedSlow
    }

    for (const [session, joined] of this.memberships) {
      session.internals.untrackGroup(this.membership)
      for (const room of joined) {
        this.rooms.get(room)?.remove(session)
      }
    }

    this.rooms.clear()
    this.memberships.clear()
    return hadRooms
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
    this.onChange(room, false)
  }
}
