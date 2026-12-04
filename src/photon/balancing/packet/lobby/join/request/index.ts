import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import type { Lobby } from '../../../../entity/lobby/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks a Master to put the client in a lobby
 * @class
 */
export class JoinLobbyRequest extends PacketAdapter {
  /**
   * Lobby to enter, or null
   */
  public readonly lobby: Lobby | null

  /**
   * Most rooms the lobby list may hold, or null
   */
  public readonly gameListCount: number | null

  /**
   * Properties rooms in the list must have, or null
   */
  public readonly gameProperties: PhotonHashtable | null

  /**
   * @param lobby lobby to enter, or null
   * @param gameListCount most rooms the lobby list may hold, or null
   * @param gameProperties properties rooms in the list must have, or null
   */
  private constructor(
    lobby: Lobby | null,
    gameListCount: number | null,
    gameProperties: PhotonHashtable | null,
  ) {
    super()

    this.lobby = lobby
    this.gameListCount = gameListCount
    this.gameProperties = gameProperties
  }

  /**
   * A request for one lobby
   * @param lobby lobby to enter, or null
   * @param gameListCount most rooms the lobby list may hold, or null
   * @param gameProperties properties rooms in the list must have, or null
   */
  public static of(
    lobby: Lobby | null = null,
    gameListCount: number | null = null,
    gameProperties: PhotonHashtable | null = null,
  ): JoinLobbyRequest {
    return new JoinLobbyRequest(lobby, gameListCount, gameProperties)
  }
}
