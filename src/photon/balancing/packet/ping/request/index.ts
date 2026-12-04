import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks a Game Server for a sign of life
 * @class
 */
export class PingRequest extends PacketAdapter {
  /**
   * Carries nothing
   */
  private constructor() {
    super()
  }

  /**
   * A ping
   */
  public static of(): PingRequest {
    return new PingRequest()
  }
}
