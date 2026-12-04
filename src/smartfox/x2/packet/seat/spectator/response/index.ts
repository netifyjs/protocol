import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A player who went back to watching, or why they could not
 * @class
 */
export class PlayerToSpectatorResponse {
  /**
   * Id of the game room
   */
  public readonly room: number

  /**
   * Id of whoever switched
   */
  public readonly user: number

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room id of the game room
   * @param user id of whoever switched
   * @param error why it failed, or null
   */
  private constructor(room: number, user: number, error: SfsError | null) {
    this.room = room
    this.user = user
    this.error = error
  }

  /**
   * A switch everyone in the room hears about
   * @param room id of the game room
   * @param user id of whoever switched
   */
  public static success(room: number, user: number): PlayerToSpectatorResponse {
    return new PlayerToSpectatorResponse(room, user, null)
  }

  /**
   * A switch the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): PlayerToSpectatorResponse {
    return new PlayerToSpectatorResponse(-1, -1, error)
  }
}
