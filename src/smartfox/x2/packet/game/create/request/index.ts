import type { RoomSettings } from '../../../../entity/settings/index.ts'

/**
 * Asks for a new managed game
 * @class
 */
export class CreateSFSGameRequest {
  /**
   * What the game room should be like
   */
  public readonly settings: RoomSettings

  /**
   * @param settings what the game room should be like
   */
  private constructor(settings: RoomSettings) {
    this.settings = settings
  }

  /**
   * A request for a new game
   * @param settings what the game room should be like
   */
  public static of(settings: RoomSettings): CreateSFSGameRequest {
    return new CreateSFSGameRequest(settings)
  }
}
