import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks a Master to take the client out of its lobby
 * @class
 */
export class LeaveLobbyRequest extends PacketAdapter {
  /**
   * Carries no parameters
   */
  private constructor() {
    super()
  }

  /**
   * A request to leave
   */
  public static of(): LeaveLobbyRequest {
    return new LeaveLobbyRequest()
  }
}
