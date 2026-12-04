import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { CreateRoomRefused } from '../../packet/create/refused/index.ts'
import { CreateRoomRequest } from '../../packet/create/request/index.ts'
import { JoinRefused } from '../../packet/join/refused/index.ts'
import { JoinRoomRequest } from '../../packet/join/request/index.ts'
import { RoomLeft } from '../../packet/leave/notice/index.ts'
import { LeaveRoomRequest } from '../../packet/leave/request/index.ts'
import { AutoJoinRequest } from '../../packet/rooms/auto/index.ts'
import { RoomList } from '../../packet/rooms/list/index.ts'
import { RoomListRequest } from '../../packet/rooms/request/index.ts'
import type { User } from '../../user/index.ts'
import { Zone } from '../../zone/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Listing, making, joining and leaving rooms
 * @class
 */
export class RoomHandler {
  /**
   * Supplies the text for a request with no login
   */
  private readonly zones: Zones

  /**
   * @param zones supplies the text for a request with no login
   */
  public constructor(zones: Zones) {
    this.zones = zones
  }

  /**
   * Lists every room
   * @param session the connection
   */
  @on<RoomListRequest>(RoomListRequest)
  public list(session: Session<User>): void {
    const zone = Zone.holding(session)
    if (zone === null) return

    session.send(RoomList.of([...zone.rooms.values()]))
  }

  /**
   * Puts the user in the first chat room with space
   * @param session the connection
   */
  @on<AutoJoinRequest>(AutoJoinRequest)
  public auto(session: Session<User>): void {
    const zone = Zone.holding(session)
    if (zone === null) {
      session.send(JoinRefused.of(this.zones.notLoggedIn))
      return
    }

    for (const room of zone.rooms.values()) {
      if (room.game || room.locked) continue
      if (zone.join(session, room.id) === null) return
    }

    session.send(JoinRefused.of(zone.messages.noRoomFree))
  }

  /**
   * Puts the user in the room they picked
   * @param session the connection
   * @param packet which room and how
   */
  @on<JoinRoomRequest>(JoinRoomRequest)
  public join(session: Session<User>, packet: JoinRoomRequest): void {
    const zone = Zone.holding(session)
    if (zone === null) {
      session.send(JoinRefused.of(this.zones.notLoggedIn))
      return
    }

    const reason = zone.join(
      session,
      packet.room,
      packet.spectator,
      packet.password,
    )
    if (reason !== null) {
      session.send(JoinRefused.of(reason))
      return
    }

    if (packet.leave) zone.leave(session, packet.old)
  }

  /**
   * Takes the user out of a room
   * @param session the connection
   * @param packet which room
   */
  @on<LeaveRoomRequest>(LeaveRoomRequest)
  public leave(session: Session<User>, packet: LeaveRoomRequest): void {
    const zone = Zone.holding(session)
    if (!zone?.leave(session, packet.room)) return

    session.send(RoomLeft.of(packet.room))
  }

  /**
   * Opens a room the user asked for
   * @param session the connection
   * @param packet what the room should be like
   */
  @on<CreateRoomRequest>(CreateRoomRequest)
  public create(session: Session<User>, packet: CreateRoomRequest): void {
    const zone = Zone.holding(session)
    const reason =
      zone === null
        ? this.zones.notLoggedIn
        : zone.create(session, packet.settings, packet.from)
    if (reason === null) return

    session.send(CreateRoomRefused.of(reason))
  }
}
