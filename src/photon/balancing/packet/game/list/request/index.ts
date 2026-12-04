import type { Lobby } from '../../../../entity/lobby/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks a Master for the rooms of a SQL lobby that pass a filter
 * @class
 */
export class GetGameListRequest extends PacketAdapter {
  /**
   * Lobby to list, or null
   */
  public readonly lobby: Lobby | null

  /**
   * Filter rooms must pass, or null
   */
  public readonly sqlFilter: string | null

  /**
   * @param lobby lobby to list, or null
   * @param sqlFilter filter rooms must pass, or null
   */
  private constructor(lobby: Lobby | null, sqlFilter: string | null) {
    super()

    this.lobby = lobby
    this.sqlFilter = sqlFilter
  }

  /**
   * A request for one lobby
   * @param lobby lobby to list, or null
   * @param sqlFilter filter rooms must pass, or null
   */
  public static of(
    lobby: Lobby | null,
    sqlFilter: string | null,
  ): GetGameListRequest {
    return new GetGameListRequest(lobby, sqlFilter)
  }
}
