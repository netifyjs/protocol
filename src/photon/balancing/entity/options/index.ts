import type { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { RoomOptionFlag } from '../../code/room/index.ts'

/**
 * The room options block a create or join carries on a Game Server
 * @class
 */
export class RoomOptions {
  /**
   * Well-known and custom room properties, or null
   */
  public readonly gameProperties: PhotonHashtable | null

  /**
   * Room options as bits, or null
   */
  public readonly flags: number | null

  /**
   * How long an inactive player keeps a seat in ms, or null
   */
  public readonly playerTtl: number | null

  /**
   * How long an empty room stays in ms, or null
   */
  public readonly emptyRoomTtl: number | null

  /**
   * Names of the plugins the room wants, or null
   */
  public readonly plugins: readonly string[] | null

  /**
   * Whether a leaver's cached events go with them, or null
   */
  public readonly cleanupCacheOnLeave: boolean | null

  /**
   * Whether a user id may join once, or null
   */
  public readonly checkUserOnJoin: boolean | null

  /**
   * Whether join and leave events are left out, or null
   */
  public readonly suppressRoomEvents: boolean | null

  /**
   * Whether user ids show up in actor properties, or null
   */
  public readonly publishUserId: boolean | null

  /**
   * @param gameProperties well-known and custom room properties, or null
   * @param flags room options as bits, or null
   * @param playerTtl how long an inactive player keeps a seat in ms, or null
   * @param emptyRoomTtl how long an empty room stays in ms, or null
   * @param plugins names of the plugins the room wants, or null
   * @param cleanupCacheOnLeave whether a leaver's cached events go, or null
   * @param checkUserOnJoin whether a user id may join once, or null
   * @param suppressRoomEvents whether join and leave events are left out, or null
   * @param publishUserId whether user ids show up in actor properties, or null
   */
  private constructor(
    gameProperties: PhotonHashtable | null,
    flags: number | null,
    playerTtl: number | null,
    emptyRoomTtl: number | null,
    plugins: readonly string[] | null,
    cleanupCacheOnLeave: boolean | null,
    checkUserOnJoin: boolean | null,
    suppressRoomEvents: boolean | null,
    publishUserId: boolean | null,
  ) {
    this.gameProperties = gameProperties
    this.flags = flags
    this.playerTtl = playerTtl
    this.emptyRoomTtl = emptyRoomTtl
    this.plugins = plugins
    this.cleanupCacheOnLeave = cleanupCacheOnLeave
    this.checkUserOnJoin = checkUserOnJoin
    this.suppressRoomEvents = suppressRoomEvents
    this.publishUserId = publishUserId
  }

  /**
   * Options with every parameter given
   * @param gameProperties well-known and custom room properties, or null
   * @param flags room options as bits, or null
   * @param playerTtl how long an inactive player keeps a seat in ms, or null
   * @param emptyRoomTtl how long an empty room stays in ms, or null
   * @param plugins names of the plugins the room wants, or null
   * @param cleanupCacheOnLeave whether a leaver's cached events go, or null
   * @param checkUserOnJoin whether a user id may join once, or null
   * @param suppressRoomEvents whether join and leave events are left out, or null
   * @param publishUserId whether user ids show up in actor properties, or null
   */
  public static of(
    gameProperties: PhotonHashtable | null,
    flags: number | null = null,
    playerTtl: number | null = null,
    emptyRoomTtl: number | null = null,
    plugins: readonly string[] | null = null,
    cleanupCacheOnLeave: boolean | null = null,
    checkUserOnJoin: boolean | null = null,
    suppressRoomEvents: boolean | null = null,
    publishUserId: boolean | null = null,
  ): RoomOptions {
    return new RoomOptions(
      gameProperties,
      flags,
      playerTtl,
      emptyRoomTtl,
      plugins,
      cleanupCacheOnLeave,
      checkUserOnJoin,
      suppressRoomEvents,
      publishUserId,
    )
  }

  /**
   * Options the way a current C# client sends them
   * @param gameProperties well-known and custom room properties
   * @param flags room options as bits
   * @param playerTtl how long an inactive player keeps a seat in ms, or null
   * @param emptyRoomTtl how long an empty room stays in ms, or null
   * @param plugins names of the plugins the room wants, or null
   */
  public static flagged(
    gameProperties: PhotonHashtable,
    flags: number,
    playerTtl: number | null = null,
    emptyRoomTtl: number | null = null,
    plugins: readonly string[] | null = null,
  ): RoomOptions {
    const bits = flags | RoomOptionFlag.CHECK_USER_ON_JOIN

    return new RoomOptions(
      gameProperties,
      bits,
      playerTtl,
      emptyRoomTtl,
      plugins,
      (bits & RoomOptionFlag.DELETE_CACHE_ON_LEAVE) !== 0,
      true,
      (bits & RoomOptionFlag.SUPPRESS_ROOM_EVENTS) !== 0 ? true : null,
      (bits & RoomOptionFlag.PUBLISH_USER_ID) !== 0 ? true : null,
    )
  }

  /**
   * The flag bits together with the options sent as separate parameters
   */
  public get roomFlags(): number {
    return (
      (this.flags ?? 0) |
      this.bit(this.checkUserOnJoin, RoomOptionFlag.CHECK_USER_ON_JOIN) |
      this.bit(this.cleanupCacheOnLeave, RoomOptionFlag.DELETE_CACHE_ON_LEAVE) |
      this.bit(this.suppressRoomEvents, RoomOptionFlag.SUPPRESS_ROOM_EVENTS) |
      this.bit(this.publishUserId, RoomOptionFlag.PUBLISH_USER_ID)
    )
  }

  /**
   * A flag bit for an option that's switched on, or zero
   * @param option what a separate parameter said, or null
   * @param flag bit that stands for it
   */
  private bit(option: boolean | null, flag: number): number {
    return option === true ? flag : 0
  }
}
