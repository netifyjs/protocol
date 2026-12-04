import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks a Name Server which regions a game can use
 * @class
 */
export class GetRegionsRequest extends PacketAdapter {
  /**
   * Id of the game, or null
   */
  public readonly applicationId: string | null

  /**
   * @param applicationId id of the game, or null
   */
  private constructor(applicationId: string | null) {
    super()

    this.applicationId = applicationId
  }

  /**
   * A request for one game
   * @param applicationId id of the game, or null
   */
  public static of(applicationId: string | null): GetRegionsRequest {
    return new GetRegionsRequest(applicationId)
  }
}
