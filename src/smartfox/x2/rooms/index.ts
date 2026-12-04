import { AutoRemove, type RoomConfig } from '../config/index.ts'
import type { MatchExpression } from '../entity/match/index.ts'
import { Room } from '../entity/room/index.ts'
import type { RoomSettings } from '../entity/settings/index.ts'
import { RoomVariable } from '../entity/variable/room/index.ts'
import { VariableType } from '../entity/variable/type/index.ts'
import type { UserVariable } from '../entity/variable/user/index.ts'
import { Hall } from '../hall/index.ts'
import type { Member } from '../member/index.ts'
import { ErrorCode } from '../packet/error/codes/index.ts'
import type { SfsError } from '../packet/error/index.ts'
import { UserEnterRoomEvent } from '../packet/event/enter/index.ts'
import { UserExitRoomEvent } from '../packet/event/exit/index.ts'
import { RoomLostEvent } from '../packet/event/lost/room/index.ts'
import { ChangeRoomCapacityResponse } from '../packet/room/capacity/response/index.ts'
import { CreateRoomResponse } from '../packet/room/create/response/index.ts'
import {
  JoinRoomResponse,
  type Occupant,
} from '../packet/room/join/response/index.ts'
import { ChangeRoomPasswordResponse } from '../packet/room/password/response/index.ts'
import { ChangeRoomNameResponse } from '../packet/room/rename/response/index.ts'
import { SetRoomVariablesResponse } from '../packet/room/variables/response/index.ts'
import { SpectatorToPlayerResponse } from '../packet/seat/player/response/index.ts'
import { PlayerToSpectatorResponse } from '../packet/seat/spectator/response/index.ts'
import { SetUserVariablesResponse } from '../packet/user/variables/response/index.ts'
import type { Zone } from '../zone/index.ts'

/**
 * How a join differs from the plain case
 */
export type JoinOptions = {
  /**
   * What the user typed as the password
   */
  readonly password?: string | null

  /**
   * Whether they come to watch
   */
  readonly spectator?: boolean

  /**
   * Room to leave afterwards, null for the last one joined, negative for none
   */
  readonly roomToLeave?: number | null

  /**
   * Whether the password and access rules are skipped
   */
  readonly forced?: boolean
}

/**
 * Creating, joining, leaving and changing a zone's rooms
 * @class
 */
export class Rooms {
  /**
   * Room variable that says whether a managed game is under way
   */
  public static readonly gameStarted: string = '$GS'

  /**
   * The zone the rooms are in
   */
  private readonly zone: Zone

  /**
   * @param zone the zone the rooms are in
   */
  public constructor(zone: Zone) {
    this.zone = zone
  }

  /**
   * Opens a room from the config
   * @param config what the room is like
   */
  public open(config: RoomConfig): Hall {
    const room = Room.of(
      this.zone.roomIds.next(),
      config.name,
      config.groupId ?? Room.defaultGroup,
    )

    room.password = config.password ?? ''
    room.passwordProtected = room.password !== ''
    room.maxUsers = config.maxUsers ?? 20
    room.maxSpectators = config.maxSpectators ?? 0
    room.maxVariables = config.maxVariables ?? this.zone.maxRoomVariables
    room.game = config.game ?? false
    room.hidden = config.hidden ?? false
    room.permissions = { ...room.permissions, ...config.permissions }
    room.events = { ...room.events, ...config.events }
    if (config.mmo !== undefined) {
      room.mmo = {
        lowerLimit: null,
        higherLimit: null,
        userMaxLimboSeconds: 50,
        proximityListUpdateMillis: 250,
        sendAOIEntryPoint: true,
        ...config.mmo,
      }
    }

    const hall = Hall.of(room)
    hall.autoRemove = AutoRemove.NEVER_REMOVE
    for (const variable of config.variables ?? []) {
      room.variables.set(
        variable.name,
        RoomVariable.of(
          variable.name,
          variable.value,
          variable.private ?? false,
          true,
        ),
      )
      hall.owners.set(variable.name, -1)
      if (variable.global === true) hall.globals.add(variable.name)
      if (variable.hidden === true) hall.secret.add(variable.name)
    }

    this.zone.enlist(hall)
    return hall
  }

  /**
   * The rooms of some groups as room lists show them
   * @param groups group ids to include
   */
  public listing(groups: Iterable<string>): Room[] {
    const wanted = new Set<string>(groups)

    return [...this.zone.halls.values()]
      .filter(
        (hall: Hall): boolean =>
          !hall.room.hidden && wanted.has(hall.room.groupId),
      )
      .map((hall: Hall): Room => hall.listed())
  }

  /**
   * Makes a room at a client's request, or says why not
   * @param settings what the room should be like
   * @param owner who asked for it, null for the server
   */
  public create(settings: RoomSettings, owner: Member | null): Hall | SfsError {
    const error = this.creationRefusal(settings, owner)
    if (error !== null) return error

    const room = Room.of(
      this.zone.roomIds.next(),
      settings.name,
      settings.groupId,
    )

    room.password = settings.password
    room.passwordProtected = settings.password !== ''
    room.game = settings.isGame || settings.game !== null
    room.maxUsers = settings.maxUsers
    room.maxSpectators = settings.maxSpectators
    room.maxVariables = Math.min(
      settings.maxVariables,
      this.zone.maxRoomVariables,
    )
    room.owner = owner?.id ?? -1
    room.dynamic = true
    room.allowOwnerOnlyInvitation = settings.allowOwnerOnlyInvitation
    room.permissions = settings.permissions ?? {
      allowNameChange: true,
      allowPasswordStateChange: true,
      allowPublicMessages: true,
      allowResizing: true,
    }
    room.events = settings.events ?? room.events
    room.extension = settings.extension
    room.mmo = settings.mmo
    room.gameSettings = settings.game

    const hall = Hall.of(room)
    hall.creator = owner?.name ?? null
    for (const variable of settings.variables.slice(0, room.maxVariables)) {
      if (variable.type === VariableType.NULL) continue

      room.variables.set(variable.name, variable)
      hall.owners.set(variable.name, room.owner)
    }

    if (settings.game?.notifyGameStarted === true) {
      room.variables.set(
        Rooms.gameStarted,
        RoomVariable.of(Rooms.gameStarted, false, true, true),
      )
      hall.owners.set(Rooms.gameStarted, -1)
      hall.globals.add(Rooms.gameStarted)
    }

    if (owner !== null) owner.created += 1
    this.zone.enlist(hall)

    const audience = this.zone.audience(hall)
    if (owner !== null) audience.add(owner)
    this.zone.tell(audience, CreateRoomResponse.success(hall.listed()))

    return hall
  }

  /**
   * Lets a user into a room, or says why not
   * @param member who's joining
   * @param hall the room
   * @param options how the join differs from the plain case
   */
  public join(
    member: Member,
    hall: Hall,
    options: JoinOptions = {},
  ): SfsError | null {
    const spectator = options.spectator ?? false
    const forced = options.forced ?? hall.invited.has(member.id)

    const error = this.joinRefusal(member, hall, options, spectator, forced)
    if (error !== null) return error

    const previous = member.lastJoined
    const playerId = hall.enter(member, spectator)
    this.zone.hear(member, hall)
    hall.invited.delete(member.id)
    member.lastJoined = hall.id

    const mmo = hall.room.mmo !== null
    const occupants: Occupant[] = mmo
      ? [{ user: member.view(playerId, true), playerId }]
      : [...hall.members.values()].map((other: Member): Occupant => {
          const seat = other.rooms.get(hall.id) ?? 0

          return { user: other.view(seat, other === member), playerId: seat }
        })
    member.send(JoinRoomResponse.success(hall.detailed(), occupants))

    if (mmo) this.zone.proximity.arrive(member, hall)
    else if (hall.room.events.allowUserEnter) {
      this.zone.tell(
        hall.members.values(),
        UserEnterRoomEvent.of(hall.id, member.view(playerId), playerId),
        member,
      )
    }

    this.zone.recount(hall)
    this.started(hall)

    const leaving = options.roomToLeave ?? previous
    const old =
      leaving === null || leaving < 0 || leaving === hall.id
        ? null
        : this.zone.hall(leaving)
    if (old !== null) this.leave(member, old)

    return null
  }

  /**
   * Takes a user out of a room and tells everyone inside
   * @param member who's leaving
   * @param hall the room
   */
  public leave(member: Member, hall: Hall): boolean {
    if (!hall.members.has(member.id)) return false

    const witnesses = hall.room.events.allowUserExit
      ? this.witnesses(member, hall)
      : new Set<Member>()
    witnesses.add(member)

    this.zone.tell(witnesses, UserExitRoomEvent.of(hall.id, member.id))
    this.release(member, hall)

    return true
  }

  /**
   * Everyone in a room who can see a user
   * @param member who's being looked at
   * @param hall the room
   */
  public witnesses(member: Member, hall: Hall): Set<Member> {
    if (hall.room.mmo === null) return new Set<Member>(hall.members.values())

    return this.zone.proximity.watchers(member, hall)
  }

  /**
   * Takes a user out of a room without telling the room they left
   * @param member who's leaving
   * @param hall the room
   */
  public release(member: Member, hall: Hall): void {
    if (hall.room.mmo !== null) this.zone.proximity.vanish(member, hall)
    if (!hall.exit(member)) return

    this.zone.unhear(member, hall)

    if (member.lastJoined === hall.id) {
      member.lastJoined = [...member.rooms.keys()].at(-1) ?? null
    }

    const dropped: RoomVariable[] = []
    for (const [name, owner] of hall.owners) {
      const variable = hall.room.variables.get(name)
      if (owner !== member.id || variable === undefined) continue
      if (variable.persistent && this.zone.find(member.id) !== null) continue

      hall.room.variables.delete(name)
      hall.owners.delete(name)
      dropped.push(RoomVariable.of(name, null))
    }

    if (dropped.length > 0) this.announce(hall, dropped)

    this.zone.recount(hall)
    this.started(hall)
    this.reap(hall)
  }

  /**
   * Removes the rooms a user who's gone left behind
   * @param member who left the zone
   */
  public orphan(member: Member): void {
    for (const hall of [...this.zone.halls.values()]) {
      if (hall.creator !== member.name) continue

      const dropped: RoomVariable[] = []
      for (const [name, owner] of hall.owners) {
        if (owner !== member.id) continue

        hall.room.variables.delete(name)
        hall.owners.delete(name)
        dropped.push(RoomVariable.of(name, null))
      }

      if (dropped.length > 0) this.announce(hall, dropped)

      hall.creator = null
      this.reap(hall)
    }
  }

  /**
   * Takes a room away and tells everyone who knew about it
   * @param hall the room
   */
  public remove(hall: Hall): void {
    if (this.zone.hall(hall.id) !== hall) return

    const audience = this.zone.audience(hall)
    for (const member of [...hall.members.values()]) {
      if (hall.room.mmo !== null) this.zone.proximity.vanish(member, hall)
      hall.exit(member)
      this.zone.unhear(member, hall)
      if (member.lastJoined === hall.id) {
        member.lastJoined = [...member.rooms.keys()].at(-1) ?? null
      }
    }

    if (hall.counting !== null) clearTimeout(hall.counting)
    this.zone.delist(hall)
    this.zone.games.close(hall)
    this.zone.tell(audience, RoomLostEvent.of(hall.id))
  }

  /**
   * Renames a room, or says why not
   * @param member who's asking
   * @param hall the room
   * @param name what it should be called
   */
  public rename(member: Member, hall: Hall, name: string): SfsError | null {
    if (!hall.room.permissions.allowNameChange || !this.owns(member, hall)) {
      return this.zone.error(
        ErrorCode.ROOM_NAME_CHANGE_PERMISSION_ERR,
        hall.name,
      )
    }

    const error = this.nameRefusal(name)
    if (error !== null) return error

    this.zone.rename(hall, name)
    this.zone.tell(
      this.zone.audience(hall),
      ChangeRoomNameResponse.success(hall.id, name),
    )

    return null
  }

  /**
   * Sets or clears a room's password, or says why not
   * @param member who's asking
   * @param hall the room
   * @param password the new password, empty for none
   */
  public lock(member: Member, hall: Hall, password: string): SfsError | null {
    if (
      !hall.room.permissions.allowPasswordStateChange ||
      !this.owns(member, hall)
    ) {
      return this.zone.error(
        ErrorCode.ROOM_PASS_CHANGE_PERMISSION_ERR,
        hall.name,
      )
    }

    const before = hall.room.passwordProtected
    hall.room.password = password
    hall.room.passwordProtected = password !== ''

    const packet = ChangeRoomPasswordResponse.success(
      hall.id,
      hall.room.passwordProtected,
    )
    if (before === hall.room.passwordProtected) member.send(packet)
    else this.zone.tell(this.zone.audience(hall), packet)

    return null
  }

  /**
   * Changes how many a room holds, or says why not
   * @param member who's asking
   * @param hall the room
   * @param maxUsers most players
   * @param maxSpectators most spectators
   */
  public resize(
    member: Member,
    hall: Hall,
    maxUsers: number,
    maxSpectators: number,
  ): SfsError | null {
    if (!hall.room.permissions.allowResizing || !this.owns(member, hall)) {
      return this.zone.error(
        ErrorCode.ROOM_CAPACITY_CHANGE_PERMISSION_ERR,
        hall.name,
      )
    }

    if (maxUsers > 0) hall.room.maxUsers = maxUsers
    if (maxSpectators >= 0) hall.room.maxSpectators = maxSpectators

    this.zone.tell(
      this.zone.audience(hall),
      ChangeRoomCapacityResponse.success(
        hall.id,
        hall.room.maxUsers,
        hall.room.maxSpectators,
      ),
    )

    return null
  }

  /**
   * Sets room variables and tells whoever can see them
   * @param hall the room
   * @param variables what to set, a null value deletes
   * @param member who's setting them, null for the server
   */
  public setVariables(
    hall: Hall,
    variables: readonly RoomVariable[],
    member: Member | null = null,
  ): void {
    const owner = member?.id ?? -1
    const changed: RoomVariable[] = []

    for (const variable of variables) {
      const known = hall.room.variables.get(variable.name)
      const locked =
        member !== null &&
        known?.hidden === true &&
        hall.owners.get(variable.name) !== owner
      if (locked) continue

      if (variable.type === VariableType.NULL) {
        if (known === undefined) continue

        hall.room.variables.delete(variable.name)
        hall.owners.delete(variable.name)
        changed.push(variable)
        continue
      }

      if (
        known === undefined &&
        hall.room.variables.size >= hall.room.maxVariables
      ) {
        continue
      }

      hall.room.variables.set(variable.name, variable)
      if (known === undefined) hall.owners.set(variable.name, owner)
      changed.push(variable)
    }

    if (changed.length > 0) this.announce(hall, changed)
  }

  /**
   * Gives a spectator a player seat, or says why not
   * @param member who's switching
   * @param hall the room
   */
  public toPlayer(member: Member, hall: Hall): SfsError | null {
    const error = this.switchRefusal(member, hall)
    if (error !== null) return error

    const seat = hall.seat()
    if (seat === null || (member.rooms.get(hall.id) ?? 0) > 0) {
      return this.zone.error(
        ErrorCode.SWITCH_NO_PLAYER_SLOTS_AVAILABLE,
        hall.name,
      )
    }

    hall.reseat(member, seat)
    this.zone.tell(
      hall.members.values(),
      SpectatorToPlayerResponse.success(hall.id, member.id, seat),
    )
    this.zone.recount(hall)
    this.started(hall)

    return null
  }

  /**
   * Moves a player to the spectators, or says why not
   * @param member who's switching
   * @param hall the room
   */
  public toSpectator(member: Member, hall: Hall): SfsError | null {
    const error = this.switchRefusal(member, hall)
    if (error !== null) return error

    if ((member.rooms.get(hall.id) ?? 0) <= 0 || !hall.fits(true)) {
      return this.zone.error(
        ErrorCode.SWITCH_NO_SPECTATOR_SLOTS_AVAILABLE,
        hall.name,
      )
    }

    hall.reseat(member, Hall.spectator)
    this.zone.tell(
      hall.members.values(),
      PlayerToSpectatorResponse.success(hall.id, member.id),
    )
    this.zone.recount(hall)
    this.started(hall)

    return null
  }

  /**
   * Rooms an expression picks
   * @param expression what to look for
   * @param group group to look in, null for every group
   * @param limit most results, 0 for no limit
   */
  public find(
    expression: MatchExpression,
    group: string | null = null,
    limit = 0,
  ): Hall[] {
    const found: Hall[] = []

    for (const hall of this.zone.halls.values()) {
      if (hall.room.hidden) continue
      if (group !== null && group !== '' && hall.room.groupId !== group) {
        continue
      }

      if (!this.matches(hall, expression)) continue

      found.push(hall)
      if (limit > 0 && found.length >= limit) break
    }

    return found
  }

  /**
   * Whether a room satisfies an expression
   * @param hall the room
   * @param expression what to look for
   */
  public matches(hall: Hall, expression: MatchExpression): boolean {
    const room = hall.room

    return expression.matches(
      (name: string): boolean | number | string | null => {
        switch (name) {
          case '${N}':
            return room.name
          case '${G}':
            return room.groupId
          case '${MXU}':
            return room.maxUsers
          case '${MXS}':
            return room.maxSpectators
          case '${UC}':
            return room.userCount
          case '${SC}':
            return room.spectatorCount
          case '${ISG}':
            return room.game
          case '${ISP}':
            return room.passwordProtected
          case '${HFP}':
            return room.userCount < room.maxUsers
          case '${IST}':
            return room.gameSettings !== null
          case '${ISM}':
            return room.mmo !== null
          case '${ISD}':
            return room.gameSettings === null && room.mmo === null
          default:
            return this.plain(room.variables.get(name))
        }
      },
    )
  }

  /**
   * Sets a user's variables and tells whoever can see them
   * @param member whose variables they are
   * @param variables what to set, a null value deletes
   */
  public setUserVariables(
    member: Member,
    variables: readonly UserVariable[],
  ): void {
    const changed: UserVariable[] = []

    for (const variable of variables) {
      const known = member.variables.has(variable.name)

      if (variable.type === VariableType.NULL) {
        if (member.variables.delete(variable.name)) changed.push(variable)
        continue
      }

      if (!known && member.variables.size >= this.zone.maxUserVariables) {
        continue
      }

      member.variables.set(variable.name, variable)
      changed.push(variable)
    }

    if (changed.length === 0) return

    member.send(SetUserVariablesResponse.of(member.id, changed))

    const open = changed.filter(
      (variable: UserVariable): boolean => !variable.hidden,
    )
    if (open.length === 0) return

    const witnesses = new Set<Member>()
    for (const id of member.rooms.keys()) {
      const hall = this.zone.hall(id)
      if (hall?.room.events.allowUserVariablesUpdate !== true) continue

      for (const witness of this.witnesses(member, hall)) {
        witnesses.add(witness)
      }
    }

    this.zone.tell(
      witnesses,
      SetUserVariablesResponse.of(member.id, open),
      member,
    )
  }

  /**
   * Users an expression picks
   * @param expression what to look for
   * @param candidates who to look through
   * @param limit most results, 0 for no limit
   */
  public findUsers(
    expression: MatchExpression,
    candidates: Iterable<Member>,
    limit = 0,
  ): Member[] {
    const found: Member[] = []

    for (const member of candidates) {
      if (!this.matchesUser(member, expression)) continue

      found.push(member)
      if (limit > 0 && found.length >= limit) break
    }

    return found
  }

  /**
   * Whether a user satisfies an expression
   * @param member the user
   * @param expression what to look for
   */
  public matchesUser(member: Member, expression: MatchExpression): boolean {
    const seats = [...member.rooms.values()]

    return expression.matches(
      (name: string): boolean | number | string | null => {
        switch (name) {
          case '${N}':
            return member.name
          case '${ISP}':
            return seats.some((seat: number): boolean => seat > 0)
          case '${ISS}':
            return seats.some((seat: number): boolean => seat < 0)
          case '${ISN}':
            return false
          case '${PRID}':
            return member.privilege
          case '${IAR}':
            return seats.length > 0
          default:
            return this.plain(member.variables.get(name))
        }
      },
    )
  }

  /**
   * Tells a room, and its group for global ones, that variables changed
   * @param hall the room
   * @param changed the variables that changed
   */
  private announce(hall: Hall, changed: readonly RoomVariable[]): void {
    const visible = hall.visible(changed)
    if (visible.length === 0) return

    this.zone.tell(
      hall.members.values(),
      SetRoomVariablesResponse.of(hall.id, visible),
    )

    const global = visible.filter((variable: RoomVariable): boolean =>
      hall.globals.has(variable.name),
    )
    if (global.length === 0 || hall.room.hidden) return

    const packet = SetRoomVariablesResponse.of(hall.id, global)
    for (const member of this.zone.subscribers(hall.room.groupId)) {
      if (!hall.members.has(member.id)) member.send(packet)
    }
  }

  /**
   * A variable's value if an expression can compare it, or null
   * @param variable a room or user variable, if there is one
   */
  private plain(
    variable: RoomVariable | UserVariable | undefined,
  ): boolean | number | string | null {
    const value = variable?.value

    return typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
      ? value
      : null
  }

  /**
   * Whether a user may change a room's name, password or size
   * @param member who's asking
   * @param hall the room
   */
  private owns(member: Member, hall: Hall): boolean {
    return (
      hall.room.owner === member.id ||
      this.zone.profile(member.privilege).superUser
    )
  }

  /**
   * Keeps a managed game's started flag in step with its players
   * @param hall the room
   */
  private started(hall: Hall): void {
    const game = hall.room.gameSettings
    if (game?.notifyGameStarted !== true) return

    const running = hall.room.userCount >= game.minPlayersToStartGame
    if (hall.room.variables.get(Rooms.gameStarted)?.value === running) return

    hall.room.variables.set(
      Rooms.gameStarted,
      RoomVariable.of(Rooms.gameStarted, running, true, true),
    )
    this.announce(hall, [
      RoomVariable.of(Rooms.gameStarted, running, true, true),
    ])
  }

  /**
   * Removes a room made at runtime once its rule says so
   * @param hall the room
   */
  private reap(hall: Hall): void {
    if (!hall.room.dynamic || hall.members.size > 0) return

    const orphaned =
      hall.creator === null || this.zone.named(hall.creator) === null
    const due =
      hall.autoRemove === AutoRemove.WHEN_EMPTY ||
      (hall.autoRemove === AutoRemove.WHEN_EMPTY_AND_CREATOR_IS_GONE &&
        orphaned) ||
      (hall.autoRemove === AutoRemove.DEFAULT && (hall.room.game || orphaned))

    if (due) this.remove(hall)
  }

  /**
   * What's wrong with a room name, or null
   * @param name the name a user picked
   */
  private nameRefusal(name: string): SfsError | null {
    if (
      name.length < this.zone.minRoomNameLength ||
      name.length > this.zone.maxRoomNameLength
    ) {
      return this.zone.error(
        ErrorCode.ROOM_NAME_BAD_SIZE,
        this.zone.minRoomNameLength,
        this.zone.maxRoomNameLength,
        name.length,
      )
    }

    const words = this.zone.words
    if (words?.names === true && words.apply(name).found.length > 0) {
      return this.zone.error(ErrorCode.ROOM_NAME_CONTAINS_BADWORDS, name)
    }

    if (this.zone.hallNamed(name) !== null) {
      return this.zone.error(ErrorCode.ROOM_DUPLICATE_NAME, name)
    }

    return null
  }

  /**
   * Why a room can't be made, or null
   * @param settings what the room should be like
   * @param owner who asked for it, null for the server
   */
  private creationRefusal(
    settings: RoomSettings,
    owner: Member | null,
  ): SfsError | null {
    const error = this.nameRefusal(settings.name)
    if (error !== null) return error

    if (!this.zone.groups.has(settings.groupId)) {
      return this.zone.error(
        ErrorCode.CREATE_ROOM_BAD_GROUP,
        settings.name,
        settings.groupId,
      )
    }

    if (this.zone.halls.size >= this.zone.maxRooms) {
      return this.zone.error(ErrorCode.CREATE_ROOM_ZONE_FULL)
    }

    if (owner !== null && owner.created >= this.zone.maxRoomsPerUser) {
      return this.zone.error(
        ErrorCode.CREATE_ROOM_EXCEED_USER_LIMIT,
        this.zone.maxRoomsPerUser,
      )
    }

    if (!(settings.maxUsers > 0)) {
      return this.zone.error(ErrorCode.CREATE_ROOM_WRONG_PARAMETER, 'maxUsers')
    }

    if (settings.maxSpectators < 0) {
      return this.zone.error(
        ErrorCode.CREATE_ROOM_WRONG_PARAMETER,
        'maxSpectators',
      )
    }

    const mmo = settings.mmo
    if (
      mmo !== null &&
      (mmo.lowerLimit === null) !== (mmo.higherLimit === null)
    ) {
      return this.zone.error(ErrorCode.CREATE_ROOM_WRONG_PARAMETER, 'mapLimits')
    }

    const game = settings.game
    if (game !== null && game.minPlayersToStartGame > settings.maxUsers) {
      return this.zone.error(
        ErrorCode.CREATE_ROOM_WRONG_PARAMETER,
        'minPlayersToStartGame',
      )
    }

    return null
  }

  /**
   * Why a user can't join a room, or null
   * @param member who's joining
   * @param hall the room
   * @param options how the join differs from the plain case
   * @param spectator whether they come to watch
   * @param forced whether the password and access rules are skipped
   */
  private joinRefusal(
    member: Member,
    hall: Hall,
    options: JoinOptions,
    spectator: boolean,
    forced: boolean,
  ): SfsError | null {
    if (hall.members.has(member.id)) {
      return this.zone.error(ErrorCode.JOIN_ALREADY_JOINED, hall.name)
    }

    if (
      !forced &&
      hall.room.passwordProtected &&
      (options.password ?? '') !== hall.room.password
    ) {
      return this.zone.error(ErrorCode.JOIN_BAD_PASSWORD, hall.name)
    }

    if (!forced && !this.zone.games.admits(member, hall, spectator)) {
      return this.zone.error(ErrorCode.JOIN_GAME_ACCESS_DENIED, hall.name)
    }

    if (
      !hall.fits(spectator) ||
      member.rooms.size >= this.zone.maxJoinedRooms
    ) {
      return this.zone.error(ErrorCode.JOIN_ROOM_FULL, hall.name)
    }

    return null
  }

  /**
   * Why a user can't switch seats in a room, or null
   * @param member who's switching
   * @param hall the room
   */
  private switchRefusal(member: Member, hall: Hall): SfsError | null {
    if (!hall.room.game) {
      return this.zone.error(ErrorCode.SWITCH_NOT_A_GAME_ROOM, hall.name)
    }

    if (!hall.members.has(member.id)) {
      return this.zone.error(ErrorCode.SWITCH_NOT_JOINED_IN_ROOM, hall.name)
    }

    return null
  }
}
