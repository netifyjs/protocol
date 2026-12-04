import type { Room } from '../../../../entity/room/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A new room, or why it could not be made
 * @class
 */
export class CreateRoomResponse {
  /**
   * Room that was added, or null
   */
  public readonly room: Room | null

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room room that was added, or null
   * @param error why it failed, or null
   */
  private constructor(room: Room | null, error: SfsError | null) {
    this.room = room
    this.error = error
  }

  /**
   * A room everyone in its group hears about
   * @param room room that was added
   */
  public static success(room: Room): CreateRoomResponse {
    return new CreateRoomResponse(room, null)
  }

  /**
   * A room the server refused to make
   * @param error why it failed
   */
  public static failure(error: SfsError): CreateRoomResponse {
    return new CreateRoomResponse(null, error)
  }
}
