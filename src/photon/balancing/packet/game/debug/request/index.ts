import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks where a room lives, for operators
 * @class
 */
export class DebugGameRequest extends PacketAdapter {
  /**
   * Name of the room
   */
  public readonly roomName: string

  /**
   * A note for the server, or null
   */
  public readonly info: string | null

  /**
   * @param roomName name of the room
   * @param info a note for the server, or null
   */
  private constructor(roomName: string, info: string | null) {
    super()

    this.roomName = roomName
    this.info = info
  }

  /**
   * A request about one room
   * @param roomName name of the room
   * @param info a note for the server, or null
   */
  public static of(
    roomName: string,
    info: string | null = null,
  ): DebugGameRequest {
    return new DebugGameRequest(roomName, info)
  }
}
