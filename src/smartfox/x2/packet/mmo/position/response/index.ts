import type { MMOItem } from '../../../../entity/item/index.ts'
import type { User } from '../../../../entity/user/index.ts'
import type { Vec3D } from '../../../../entity/vector/index.ts'

/**
 * A user who came into view
 */
export type ProximityUser = {
  /**
   * Who it is
   */
  readonly user: User

  /**
   * Their player id in the MMO room
   */
  readonly playerId: number

  /**
   * Where they crossed into view, or null
   */
  readonly entry: Vec3D | null
}

/**
 * An item that came into view
 */
export type ProximityItem = {
  /**
   * What it is
   */
  readonly item: MMOItem

  /**
   * Where it crossed into view, or null
   */
  readonly entry: Vec3D | null
}

/**
 * Who and what entered or left a user's area of interest
 * @class
 */
export class SetUserPositionResponse {
  /**
   * Id of the MMO room
   */
  public readonly room: number

  /**
   * Users who came into view
   */
  public readonly addedUsers: readonly ProximityUser[]

  /**
   * Ids of users who went out of view
   */
  public readonly removedUsers: readonly number[]

  /**
   * Items that came into view
   */
  public readonly addedItems: readonly ProximityItem[]

  /**
   * Ids of items that went out of view
   */
  public readonly removedItems: readonly number[]

  /**
   * @param room id of the MMO room
   * @param addedUsers users who came into view
   * @param removedUsers ids of users who went out of view
   * @param addedItems items that came into view
   * @param removedItems ids of items that went out of view
   */
  private constructor(
    room: number,
    addedUsers: readonly ProximityUser[],
    removedUsers: readonly number[],
    addedItems: readonly ProximityItem[],
    removedItems: readonly number[],
  ) {
    this.room = room
    this.addedUsers = addedUsers
    this.removedUsers = removedUsers
    this.addedItems = addedItems
    this.removedItems = removedItems
  }

  /**
   * A proximity list update
   * @param room id of the MMO room
   * @param addedUsers users who came into view
   * @param removedUsers ids of users who went out of view
   * @param addedItems items that came into view
   * @param removedItems ids of items that went out of view
   */
  public static of(
    room: number,
    addedUsers: readonly ProximityUser[],
    removedUsers: readonly number[],
    addedItems: readonly ProximityItem[] = [],
    removedItems: readonly number[] = [],
  ): SetUserPositionResponse {
    return new SetUserPositionResponse(
      room,
      addedUsers,
      removedUsers,
      addedItems,
      removedItems,
    )
  }
}
