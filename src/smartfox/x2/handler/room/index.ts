import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import type { Room } from '../../entity/room/index.ts'
import type { User } from '../../entity/user/index.ts'
import type { Hall } from '../../hall/index.ts'
import type { Member } from '../../member/index.ts'
import { ErrorCode } from '../../packet/error/codes/index.ts'
import { SfsError } from '../../packet/error/index.ts'
import { FindRoomsRequest } from '../../packet/find/rooms/request/index.ts'
import { FindRoomsResponse } from '../../packet/find/rooms/response/index.ts'
import { FindUsersRequest } from '../../packet/find/users/request/index.ts'
import { FindUsersResponse } from '../../packet/find/users/response/index.ts'
import { SubscribeRoomGroupRequest } from '../../packet/group/subscribe/request/index.ts'
import { SubscribeRoomGroupResponse } from '../../packet/group/subscribe/response/index.ts'
import { UnsubscribeRoomGroupRequest } from '../../packet/group/unsubscribe/request/index.ts'
import { UnsubscribeRoomGroupResponse } from '../../packet/group/unsubscribe/response/index.ts'
import { SetUserPositionRequest } from '../../packet/mmo/position/request/index.ts'
import { ChangeRoomCapacityRequest } from '../../packet/room/capacity/request/index.ts'
import { ChangeRoomCapacityResponse } from '../../packet/room/capacity/response/index.ts'
import { CreateRoomRequest } from '../../packet/room/create/request/index.ts'
import { CreateRoomResponse } from '../../packet/room/create/response/index.ts'
import { JoinRoomRequest } from '../../packet/room/join/request/index.ts'
import { JoinRoomResponse } from '../../packet/room/join/response/index.ts'
import { LeaveRoomRequest } from '../../packet/room/leave/request/index.ts'
import { ChangeRoomPasswordRequest } from '../../packet/room/password/request/index.ts'
import { ChangeRoomPasswordResponse } from '../../packet/room/password/response/index.ts'
import { QuickJoinOrCreateRoomRequest } from '../../packet/room/quick/request/index.ts'
import { ChangeRoomNameRequest } from '../../packet/room/rename/request/index.ts'
import { ChangeRoomNameResponse } from '../../packet/room/rename/response/index.ts'
import { SetRoomVariablesRequest } from '../../packet/room/variables/request/index.ts'
import { SpectatorToPlayerRequest } from '../../packet/seat/player/request/index.ts'
import { SpectatorToPlayerResponse } from '../../packet/seat/player/response/index.ts'
import { PlayerToSpectatorRequest } from '../../packet/seat/spectator/request/index.ts'
import { PlayerToSpectatorResponse } from '../../packet/seat/spectator/response/index.ts'
import { SetUserVariablesRequest } from '../../packet/user/variables/request/index.ts'
import type { Zone } from '../../zone/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Rooms, groups, variables, seats and positions
 * @class
 */
export class RoomHandler {
  /**
   * Every zone of the server
   */
  private readonly zones: Zones

  /**
   * @param zones every zone of the server
   */
  public constructor(zones: Zones) {
    this.zones = zones
  }

  /**
   * Lets a user into a room by id or name
   * @param session the connection
   * @param packet which room and how
   */
  @on<JoinRoomRequest>(JoinRoomRequest)
  public join(session: Session<Member>, packet: JoinRoomRequest): void {
    const caller = this.zones.admit(session, 'JoinRoom')
    if (caller === null) return

    const { member, zone } = caller
    const hall =
      packet.id !== null
        ? zone.hall(packet.id)
        : packet.name !== null
          ? zone.hallNamed(packet.name)
          : null

    const error =
      hall === null
        ? zone.error(ErrorCode.JOIN_BAD_ROOM)
        : zone.rooms.join(member, hall, {
            password: packet.password,
            spectator: packet.spectator,
            roomToLeave: packet.roomToLeave,
          })
    if (error !== null) member.send(JoinRoomResponse.failure(error))
  }

  /**
   * Makes a room and maybe joins it
   * @param session the connection
   * @param packet what the room should be like
   */
  @on<CreateRoomRequest>(CreateRoomRequest)
  public create(session: Session<Member>, packet: CreateRoomRequest): void {
    const caller = this.zones.admit(session, 'CreateRoom')
    if (caller === null) return

    const { member, zone } = caller
    const hall = zone.rooms.create(packet.settings, member)
    if (hall instanceof SfsError) {
      member.send(CreateRoomResponse.failure(hall))
      return
    }

    if (!packet.autoJoin) return

    const error = zone.rooms.join(member, hall, {
      password: packet.settings.password,
      roomToLeave: packet.roomToLeave ?? -1,
    })
    if (error !== null) member.send(JoinRoomResponse.failure(error))
  }

  /**
   * Joins the first room that matches, or makes one
   * @param session the connection
   * @param packet what to look for and what to make
   */
  @on<QuickJoinOrCreateRoomRequest>(QuickJoinOrCreateRoomRequest)
  public quick(
    session: Session<Member>,
    packet: QuickJoinOrCreateRoomRequest,
  ): void {
    const caller = this.zones.admit(session, 'QuickJoinOrCreateRoom')
    if (caller === null) return

    const { member, zone } = caller
    const options = { roomToLeave: packet.roomToLeave }

    for (const group of packet.groups) {
      for (const hall of zone.rooms.find(packet.expression, group)) {
        if (hall.room.passwordProtected || hall.members.has(member.id)) continue
        if (zone.rooms.join(member, hall, options) === null) return
      }
    }

    const hall = zone.rooms.create(packet.settings, member)
    if (hall instanceof SfsError) {
      member.send(CreateRoomResponse.failure(hall))
      return
    }

    const error = zone.rooms.join(member, hall, {
      ...options,
      password: packet.settings.password,
    })
    if (error !== null) member.send(JoinRoomResponse.failure(error))
  }

  /**
   * Takes a user out of a room
   * @param session the connection
   * @param packet which room, or none for the last one joined
   */
  @on<LeaveRoomRequest>(LeaveRoomRequest)
  public leave(session: Session<Member>, packet: LeaveRoomRequest): void {
    const caller = this.zones.admit(session, 'LeaveRoom')
    if (caller === null) return

    const hall = this.joined(caller.zone, caller.member, packet.room)
    if (hall !== null) caller.zone.rooms.leave(caller.member, hall)
  }

  /**
   * Renames a room
   * @param session the connection
   * @param packet which room and its new name
   */
  @on<ChangeRoomNameRequest>(ChangeRoomNameRequest)
  public rename(session: Session<Member>, packet: ChangeRoomNameRequest): void {
    const caller = this.zones.admit(session, 'ChangeRoomName')
    if (caller === null) return

    const { member, zone } = caller
    const hall = zone.hall(packet.room)
    const error =
      hall === null
        ? zone.error(ErrorCode.JOIN_BAD_ROOM)
        : zone.rooms.rename(member, hall, packet.name)
    if (error !== null) member.send(ChangeRoomNameResponse.failure(error))
  }

  /**
   * Sets or clears a room's password
   * @param session the connection
   * @param packet which room and its new password
   */
  @on<ChangeRoomPasswordRequest>(ChangeRoomPasswordRequest)
  public lock(
    session: Session<Member>,
    packet: ChangeRoomPasswordRequest,
  ): void {
    const caller = this.zones.admit(session, 'ChangeRoomPassword')
    if (caller === null) return

    const { member, zone } = caller
    const hall = zone.hall(packet.room)
    const error =
      hall === null
        ? zone.error(ErrorCode.JOIN_BAD_ROOM)
        : zone.rooms.lock(member, hall, packet.password)
    if (error !== null) member.send(ChangeRoomPasswordResponse.failure(error))
  }

  /**
   * Changes how many a room holds
   * @param session the connection
   * @param packet which room and its new limits
   */
  @on<ChangeRoomCapacityRequest>(ChangeRoomCapacityRequest)
  public resize(
    session: Session<Member>,
    packet: ChangeRoomCapacityRequest,
  ): void {
    const caller = this.zones.admit(session, 'ChangeRoomCapacity')
    if (caller === null) return

    const { member, zone } = caller
    const hall = zone.hall(packet.room)
    const error =
      hall === null
        ? zone.error(ErrorCode.JOIN_BAD_ROOM)
        : zone.rooms.resize(member, hall, packet.maxUsers, packet.maxSpectators)
    if (error !== null) member.send(ChangeRoomCapacityResponse.failure(error))
  }

  /**
   * Sets variables on a room the user is in
   * @param session the connection
   * @param packet which room and which variables
   */
  @on<SetRoomVariablesRequest>(SetRoomVariablesRequest)
  public roomVariables(
    session: Session<Member>,
    packet: SetRoomVariablesRequest,
  ): void {
    const caller = this.zones.admit(session, 'SetRoomVariables')
    if (caller === null) return

    const hall = this.joined(caller.zone, caller.member, packet.room)
    if (hall === null) return

    caller.zone.rooms.setVariables(hall, packet.variables, caller.member)
  }

  /**
   * Sets a user's own variables
   * @param session the connection
   * @param packet which variables
   */
  @on<SetUserVariablesRequest>(SetUserVariablesRequest)
  public userVariables(
    session: Session<Member>,
    packet: SetUserVariablesRequest,
  ): void {
    const caller = this.zones.admit(session, 'SetUserVariables')
    if (caller === null) return

    caller.zone.rooms.setUserVariables(caller.member, packet.variables)
  }

  /**
   * Starts sending a user a group's room list
   * @param session the connection
   * @param packet which group
   */
  @on<SubscribeRoomGroupRequest>(SubscribeRoomGroupRequest)
  public subscribe(
    session: Session<Member>,
    packet: SubscribeRoomGroupRequest,
  ): void {
    const caller = this.zones.admit(session, 'SubscribeRoomGroup')
    if (caller === null) return

    const { member, zone } = caller
    const group = packet.groupId
    const error = !zone.groups.has(group)
      ? zone.error(ErrorCode.SUBSCRIBE_GROUP_NOT_FOUND, group)
      : member.groups.has(group)
        ? zone.error(ErrorCode.SUBSCRIBE_GROUP_ALREADY_SUBSCRIBED, group)
        : null
    if (error !== null) {
      member.send(SubscribeRoomGroupResponse.failure(error))
      return
    }

    member.groups.add(group)
    zone.follow(member, group)
    member.send(
      SubscribeRoomGroupResponse.success(group, zone.rooms.listing([group])),
    )
  }

  /**
   * Stops sending a user a group's room list
   * @param session the connection
   * @param packet which group
   */
  @on<UnsubscribeRoomGroupRequest>(UnsubscribeRoomGroupRequest)
  public unsubscribe(
    session: Session<Member>,
    packet: UnsubscribeRoomGroupRequest,
  ): void {
    const caller = this.zones.admit(session, 'UnsubscribeRoomGroup')
    if (caller === null) return

    const { member, zone } = caller
    const group = packet.groupId
    const error = !zone.groups.has(group)
      ? zone.error(ErrorCode.UNSUBSCRIBE_GROUP_NOT_FOUND, group)
      : !member.groups.has(group)
        ? zone.error(ErrorCode.UNSUBSCRIBE_GROUP_NOT_SUBSCRIBED, group)
        : null
    if (error !== null) {
      member.send(UnsubscribeRoomGroupResponse.failure(error))
      return
    }

    member.groups.delete(group)
    zone.unfollow(member, group)
    member.send(UnsubscribeRoomGroupResponse.success(group))
  }

  /**
   * Gives a spectator a player seat
   * @param session the connection
   * @param packet which room, or none for the last one joined
   */
  @on<SpectatorToPlayerRequest>(SpectatorToPlayerRequest)
  public toPlayer(
    session: Session<Member>,
    packet: SpectatorToPlayerRequest,
  ): void {
    const caller = this.zones.admit(session, 'SpectatorToPlayer')
    if (caller === null) return

    const { member, zone } = caller
    const hall = this.aimed(zone, member, packet.room)
    const error =
      hall === null
        ? zone.error(ErrorCode.SWITCH_NOT_JOINED_IN_ROOM, '')
        : zone.rooms.toPlayer(member, hall)
    if (error !== null) member.send(SpectatorToPlayerResponse.failure(error))
  }

  /**
   * Moves a player to the spectators
   * @param session the connection
   * @param packet which room, or none for the last one joined
   */
  @on<PlayerToSpectatorRequest>(PlayerToSpectatorRequest)
  public toSpectator(
    session: Session<Member>,
    packet: PlayerToSpectatorRequest,
  ): void {
    const caller = this.zones.admit(session, 'PlayerToSpectator')
    if (caller === null) return

    const { member, zone } = caller
    const hall = this.aimed(zone, member, packet.room)
    const error =
      hall === null
        ? zone.error(ErrorCode.SWITCH_NOT_JOINED_IN_ROOM, '')
        : zone.rooms.toSpectator(member, hall)
    if (error !== null) member.send(PlayerToSpectatorResponse.failure(error))
  }

  /**
   * Lists the rooms an expression picks
   * @param session the connection
   * @param packet what to look for
   */
  @on<FindRoomsRequest>(FindRoomsRequest)
  public findRooms(session: Session<Member>, packet: FindRoomsRequest): void {
    const caller = this.zones.admit(session, 'FindRooms')
    if (caller === null) return

    caller.member.send(
      FindRoomsResponse.of(
        caller.zone.rooms
          .find(packet.expression, packet.groupId, packet.limit)
          .map((hall: Hall): Room => hall.listed()),
      ),
    )
  }

  /**
   * Lists the users an expression picks
   * @param session the connection
   * @param packet what to look for and where
   */
  @on<FindUsersRequest>(FindUsersRequest)
  public findUsers(session: Session<Member>, packet: FindUsersRequest): void {
    const caller = this.zones.admit(session, 'FindUsers')
    if (caller === null) return

    const { member, zone } = caller
    const candidates = new Set<Member>()

    if (packet.room !== null) {
      for (const other of zone.hall(packet.room)?.members.values() ?? []) {
        candidates.add(other)
      }
    } else if (packet.groupId !== null) {
      for (const hall of zone.halls.values()) {
        if (hall.room.groupId !== packet.groupId) continue

        for (const other of hall.members.values()) {
          candidates.add(other)
        }
      }
    } else {
      for (const other of zone.members.values()) {
        candidates.add(other)
      }
    }

    member.send(
      FindUsersResponse.of(
        zone.rooms
          .findUsers(packet.expression, candidates, packet.limit)
          .map((other: Member): User => other.view()),
      ),
    )
  }

  /**
   * Moves a user inside an MMO room
   * @param session the connection
   * @param packet which room and where
   */
  @on<SetUserPositionRequest>(SetUserPositionRequest)
  public position(
    session: Session<Member>,
    packet: SetUserPositionRequest,
  ): void {
    const caller = this.zones.admit(session, 'SetUserPosition')
    if (caller === null || packet.position === null) return

    const hall = this.joined(caller.zone, caller.member, packet.room)
    if (hall === null) return

    caller.zone.proximity.setPosition(caller.member, hall, packet.position)
  }

  /**
   * The room a request is aimed at, or null
   * @param zone the user's zone
   * @param member who's asking
   * @param id the room's id, null or negative for the last one joined
   */
  private aimed(zone: Zone, member: Member, id: number | null): Hall | null {
    const target = id === null || id < 0 ? member.lastJoined : id

    return target === null ? null : zone.hall(target)
  }

  /**
   * The room a request is aimed at if the user is inside, or null
   * @param zone the user's zone
   * @param member who's asking
   * @param id the room's id, null or negative for the last one joined
   */
  private joined(zone: Zone, member: Member, id: number | null): Hall | null {
    const hall = this.aimed(zone, member, id)

    return hall?.members.has(member.id) === true ? hall : null
  }
}
