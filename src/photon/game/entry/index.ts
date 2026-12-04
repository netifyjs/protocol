import { ActorProperty } from '../../balancing/code/actor/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { GameProperty } from '../../balancing/code/game/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { ParameterCode } from '../../balancing/code/parameter/index.ts'
import { RoomOptionFlag } from '../../balancing/code/room/index.ts'
import type { RoomEntry } from '../../balancing/entity/entry/index.ts'
import type { Lobby } from '../../balancing/entity/lobby/index.ts'
import type { RoomOptions } from '../../balancing/entity/options/index.ts'
import { CreateGameRequest } from '../../balancing/packet/game/create/request/index.ts'
import { CreateGameResponse } from '../../balancing/packet/game/create/response/index.ts'
import type { JoinGameRequest } from '../../balancing/packet/game/join/request/index.ts'
import { JoinGameResponse } from '../../balancing/packet/game/join/response/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { JsonKeys } from '../../message/json/keys/index.ts'
import { PropertyBag } from '../bag/index.ts'
import { Fault } from '../fault/index.ts'
import { WellKnownProperties } from '../wellknown/index.ts'

/**
 * A request to get into a room
 */
export type EntryRequest = CreateGameRequest | JoinGameRequest

/**
 * The answer to a request to get into a room
 */
export type EntryResponse = CreateGameResponse | JoinGameResponse

/**
 * A create or join request read the way a room needs it
 * @class
 */
export class EntrySetup {
  /**
   * Key of the property that says an actor is away
   */
  private static readonly INACTIVE: PhotonValue = PhotonValue.byte(
    ActorProperty.IS_INACTIVE,
  )

  /**
   * Key of the property that holds an actor's user id
   */
  private static readonly USER: PhotonValue = PhotonValue.byte(
    ActorProperty.USER_ID,
  )

  /**
   * What the client sent
   */
  public readonly packet: EntryRequest

  /**
   * Whether the client asked to create the room
   */
  public readonly creating: boolean

  /**
   * Name of the room, or an empty text
   */
  public readonly roomName: string

  /**
   * How the client wants in
   */
  public readonly mode: number

  /**
   * Actor number to come back as, or 0
   */
  public readonly actorNumber: number

  /**
   * Room properties with their well-known keys tidied
   */
  public readonly properties: PhotonHashtable

  /**
   * Properties of the player without the keys the server owns
   */
  public readonly actorProperties: PhotonHashtable

  /**
   * Whether others hear about the player's properties
   */
  public readonly broadcast: boolean

  /**
   * Room option bits
   */
  public readonly flags: number

  /**
   * How long a player's seat is kept in ms
   */
  public readonly playerTtl: number

  /**
   * How long the empty room stays in ms
   */
  public readonly emptyRoomTtl: number

  /**
   * User ids to keep a seat for, or null
   */
  public readonly expectedUsers: readonly string[] | null

  /**
   * Lobby the room is listed in, or null
   */
  public readonly lobby: Lobby | null

  /**
   * Plugins the client asked for, or null
   */
  public readonly plugins: readonly string[] | null

  /**
   * First cache slice to replay, or null
   */
  public readonly cacheSliceIndex: number | null

  /**
   * Whether a second connection may take the seat over
   */
  public readonly forceRejoin: boolean

  /**
   * Why the request is refused, or null
   */
  public readonly fault: Fault | null

  /**
   * @param packet what the client sent
   * @param json whether the client speaks JSON
   * @param userId user id of the client
   */
  private constructor(packet: EntryRequest, json: boolean, userId: string) {
    const creating = packet instanceof CreateGameRequest
    const options = packet.options
    const known = WellKnownProperties.read(
      EntrySetup.promoted(options?.gameProperties ?? null, json, JsonKeys.ROOM),
    )
    const actorNumber = creating ? 0 : (packet.actorNumber ?? 0)
    const mode = creating ? JoinMode.DEFAULT : packet.joinMode

    this.packet = packet
    this.creating = creating
    this.roomName = packet.roomName ?? ''
    this.actorNumber = actorNumber
    this.mode =
      actorNumber > 0 && !EntrySetup.rejoins(mode)
        ? JoinMode.JOIN_OR_REJOIN
        : mode
    this.properties = known.properties
    this.actorProperties = EntrySetup.stripped(
      EntrySetup.promoted(packet.playerProperties, json, JsonKeys.ACTOR),
    )
    this.broadcast = packet.broadcast
    this.flags = EntrySetup.bits(options)
    this.playerTtl =
      EntrySetup.positive(options?.playerTtl) ??
      known.number(GameProperty.PLAYER_TTL) ??
      0
    this.emptyRoomTtl =
      EntrySetup.positive(options?.emptyRoomTtl) ??
      known.number(GameProperty.EMPTY_ROOM_TTL) ??
      0
    this.expectedUsers = EntrySetup.unique(
      packet.expectedUsers ??
        WellKnownProperties.users(known.value(GameProperty.EXPECTED_USERS)),
    )
    this.lobby = packet.lobby
    this.plugins = options?.plugins ?? null
    this.cacheSliceIndex = creating ? null : packet.cacheSliceIndex
    this.forceRejoin = creating ? false : packet.forceRejoin
    this.fault = this.refusal(known, userId)
  }

  /**
   * Reads a create or join request
   * @param packet what the client sent
   * @param json whether the client speaks JSON
   * @param userId user id of the client
   */
  public static read(
    packet: EntryRequest,
    json: boolean,
    userId: string,
  ): EntrySetup {
    return new EntrySetup(packet, json, userId)
  }

  /**
   * A table with the well-known keys of a JSON client as bytes, or null
   * @param table properties as the client sent them, or null
   * @param json whether the client speaks JSON
   * @param codes property codes to look for
   */
  public static promoted(
    table: PhotonHashtable | null,
    json: boolean,
    codes: readonly number[],
  ): PhotonHashtable | null {
    return table === null || !json ? table : JsonKeys.promote(table, codes)
  }

  /**
   * Player properties without the keys the server owns
   * @param table properties as the client sent them, or null
   */
  public static stripped(table: PhotonHashtable | null): PhotonHashtable {
    if (table === null) return PhotonHashtable.of()
    if (!table.has(EntrySetup.INACTIVE) && !table.has(EntrySetup.USER)) {
      return table
    }

    const stripped = PropertyBag.copy(table)

    stripped.delete(EntrySetup.INACTIVE)
    stripped.delete(EntrySetup.USER)

    return stripped
  }

  /**
   * Whether a join mode asks for an old seat
   * @param mode how the client wants in
   */
  private static rejoins(mode: number): boolean {
    return mode === JoinMode.JOIN_OR_REJOIN || mode === JoinMode.REJOIN_ONLY
  }

  /**
   * A time that isn't zero, or null
   * @param time what the request said, or nothing
   */
  private static positive(time: number | null | undefined): number | null {
    return time == null || time === 0 ? null : time
  }

  /**
   * A list without repeats, or null
   * @param names user ids as sent, or null
   */
  private static unique(
    names: readonly string[] | null,
  ): readonly string[] | null {
    return names === null ? null : [...new Set<string>(names)]
  }

  /**
   * Room option bits of a request
   * @param options the room options block, or null
   */
  private static bits(options: RoomOptions | null): number {
    if (options === null) return 0
    if (options.flags !== null) return options.flags

    return (
      (options.checkUserOnJoin === true
        ? RoomOptionFlag.CHECK_USER_ON_JOIN
        : 0) |
      (options.cleanupCacheOnLeave === true
        ? RoomOptionFlag.DELETE_CACHE_ON_LEAVE
        : 0) |
      (options.suppressRoomEvents === true
        ? RoomOptionFlag.SUPPRESS_ROOM_EVENTS
        : 0) |
      (options.publishUserId === true ? RoomOptionFlag.PUBLISH_USER_ID : 0)
    )
  }

  /**
   * Whether the client asks for an old seat
   */
  public get rejoining(): boolean {
    return EntrySetup.rejoins(this.mode)
  }

  /**
   * The answer that lets the client in
   * @param entry what the client learns about the room
   */
  public accept(entry: RoomEntry): EntryResponse {
    return this.creating
      ? CreateGameResponse.game(entry).to(this.packet)
      : JoinGameResponse.game(entry).to(this.packet)
  }

  /**
   * The answer that keeps the client out
   * @param fault why
   */
  public refuse(fault: Fault): EntryResponse {
    return this.creating
      ? CreateGameResponse.failure(fault.code, fault.message).to(this.packet)
      : JoinGameResponse.failure(fault.code, fault.message).to(this.packet)
  }

  /**
   * Why the request is refused, or null
   * @param known room properties after their type check
   * @param userId user id of the client
   */
  private refusal(known: WellKnownProperties, userId: string): Fault | null {
    if (this.packet.roomName === null) {
      return Fault.invalid(ErrorMessage.MISSING_VALUE, ParameterCode.ROOM_NAME)
    }

    if (known.fault !== null) {
      return Fault.of(ErrorCode.OPERATION_INVALID, known.fault)
    }

    const users = this.expectedUsers
    if (users === null) return null
    if (users.includes('')) {
      return Fault.invalid(ErrorMessage.SLOT_CAN_NOT_HAVE_EMPTY_NAME)
    }

    const limit = known.number(GameProperty.MAX_PLAYERS) ?? 0
    const seats = users.length + (users.includes(userId) ? 0 : 1)
    if (limit !== 0 && seats > limit) {
      return Fault.invalid(
        'Reserved slots count is bigger then max player value',
      )
    }

    return null
  }
}
