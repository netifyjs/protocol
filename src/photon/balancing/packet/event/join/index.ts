import type { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a room that somebody entered
 * @class
 */
export class JoinEvent extends PacketAdapter {
  /**
   * Actor number of whoever entered
   */
  public readonly actorNumber: number

  /**
   * Active actor numbers, or null
   */
  public readonly actors: readonly number[] | null

  /**
   * Properties of whoever entered, or null
   */
  public readonly playerProperties: PhotonHashtable | null

  /**
   * @param actorNumber actor number of whoever entered
   * @param actors active actor numbers, or null
   * @param playerProperties properties of whoever entered, or null
   */
  private constructor(
    actorNumber: number,
    actors: readonly number[] | null,
    playerProperties: PhotonHashtable | null,
  ) {
    super()

    this.actorNumber = actorNumber
    this.actors = actors
    this.playerProperties = playerProperties
  }

  /**
   * An event about one new actor
   * @param actorNumber actor number of whoever entered
   * @param actors active actor numbers, or null
   * @param playerProperties properties of whoever entered, or null
   */
  public static of(
    actorNumber: number,
    actors: readonly number[] | null,
    playerProperties: PhotonHashtable | null = null,
  ): JoinEvent {
    return new JoinEvent(actorNumber, actors, playerProperties)
  }
}
