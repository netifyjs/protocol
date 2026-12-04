import type { PhotonHashtable } from '../../../binary/hashtable/index.ts'

/**
 * What a Game Server tells a peer that just entered a room
 * @class
 */
export class RoomEntry {
  /**
   * Actor number the peer got
   */
  public readonly actorNumber: number

  /**
   * Actor numbers in the room, or null
   */
  public readonly actors: readonly number[] | null

  /**
   * Room properties, or null
   */
  public readonly gameProperties: PhotonHashtable | null

  /**
   * Properties of the other actors by actor number, or null
   */
  public readonly playerProperties: PhotonHashtable | null

  /**
   * Room options as bits, or null
   */
  public readonly flags: number | null

  /**
   * @param actorNumber actor number the peer got
   * @param actors actor numbers in the room, or null
   * @param gameProperties room properties, or null
   * @param playerProperties properties of the other actors, or null
   * @param flags room options as bits, or null
   */
  private constructor(
    actorNumber: number,
    actors: readonly number[] | null,
    gameProperties: PhotonHashtable | null,
    playerProperties: PhotonHashtable | null,
    flags: number | null,
  ) {
    this.actorNumber = actorNumber
    this.actors = actors
    this.gameProperties = gameProperties
    this.playerProperties = playerProperties
    this.flags = flags
  }

  /**
   * The state of a room as one peer enters it
   * @param actorNumber actor number the peer got
   * @param actors actor numbers in the room, or null
   * @param gameProperties room properties, or null
   * @param playerProperties properties of the other actors, or null
   * @param flags room options as bits, or null
   */
  public static of(
    actorNumber: number,
    actors: readonly number[] | null = null,
    gameProperties: PhotonHashtable | null = null,
    playerProperties: PhotonHashtable | null = null,
    flags: number | null = null,
  ): RoomEntry {
    return new RoomEntry(
      actorNumber,
      actors,
      gameProperties,
      playerProperties,
      flags,
    )
  }
}
