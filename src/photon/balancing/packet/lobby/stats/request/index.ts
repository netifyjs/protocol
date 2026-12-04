import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks a Master for the player and room counts of lobbies
 * @class
 */
export class GetLobbyStatsRequest extends PacketAdapter {
  /**
   * Names of the lobbies, or null
   */
  public readonly names: readonly string[] | null

  /**
   * Kind of each lobby, or null
   */
  public readonly types: Uint8Array | null

  /**
   * @param names names of the lobbies, or null
   * @param types kind of each lobby, or null
   */
  private constructor(
    names: readonly string[] | null,
    types: Uint8Array | null,
  ) {
    super()

    this.names = names
    this.types = types
  }

  /**
   * A request for some lobbies, or for all of them
   * @param names names of the lobbies, or null
   * @param types kind of each lobby, or null
   */
  public static of(
    names: readonly string[] | null = null,
    types: Uint8Array | null = null,
  ): GetLobbyStatsRequest {
    return new GetLobbyStatsRequest(names, types)
  }
}
