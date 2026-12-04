import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Changes what the server sends this client
 * @class
 */
export class ServerSettingsRequest extends PacketAdapter {
  /**
   * Whether lobby statistics are wanted from now on, or null
   */
  public readonly lobbyStats: boolean | null

  /**
   * @param lobbyStats whether lobby statistics are wanted from now on, or null
   */
  private constructor(lobbyStats: boolean | null) {
    super()

    this.lobbyStats = lobbyStats
  }

  /**
   * A request with one setting
   * @param lobbyStats whether lobby statistics are wanted from now on, or null
   */
  public static of(lobbyStats: boolean | null): ServerSettingsRequest {
    return new ServerSettingsRequest(lobbyStats)
  }
}
