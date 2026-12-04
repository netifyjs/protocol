import type { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * The rooms of a lobby that changed
 * @class
 */
export class GameListUpdateEvent extends PacketAdapter {
  /**
   * Room properties by room name, changed rooms alone
   */
  public readonly games: PhotonHashtable

  /**
   * @param games room properties by room name, changed rooms alone
   */
  private constructor(games: PhotonHashtable) {
    super()

    this.games = games
  }

  /**
   * A list of changed rooms
   * @param games room properties by room name, changed rooms alone
   */
  public static of(games: PhotonHashtable): GameListUpdateEvent {
    return new GameListUpdateEvent(games)
  }
}
