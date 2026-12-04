import type { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Every room a lobby lists
 * @class
 */
export class GameListEvent extends PacketAdapter {
  /**
   * Room properties by room name
   */
  public readonly games: PhotonHashtable

  /**
   * @param games room properties by room name
   */
  private constructor(games: PhotonHashtable) {
    super()

    this.games = games
  }

  /**
   * A list of rooms
   * @param games room properties by room name
   */
  public static of(games: PhotonHashtable): GameListEvent {
    return new GameListEvent(games)
  }
}
