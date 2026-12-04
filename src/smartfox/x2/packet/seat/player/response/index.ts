import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A spectator who took a player seat, or why they could not
 * @class
 */
export class SpectatorToPlayerResponse {
  /**
   * Id of the game room
   */
  public readonly room: number

  /**
   * Id of whoever switched
   */
  public readonly user: number

  /**
   * Seat they now hold
   */
  public readonly playerId: number

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room id of the game room
   * @param user id of whoever switched
   * @param playerId seat they now hold
   * @param error why it failed, or null
   */
  private constructor(
    room: number,
    user: number,
    playerId: number,
    error: SfsError | null,
  ) {
    this.room = room
    this.user = user
    this.playerId = playerId
    this.error = error
  }

  /**
   * A switch everyone in the room hears about
   * @param room id of the game room
   * @param user id of whoever switched
   * @param playerId seat they now hold
   */
  public static success(
    room: number,
    user: number,
    playerId: number,
  ): SpectatorToPlayerResponse {
    return new SpectatorToPlayerResponse(room, user, playerId, null)
  }

  /**
   * A switch the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): SpectatorToPlayerResponse {
    return new SpectatorToPlayerResponse(-1, -1, 0, error)
  }
}
