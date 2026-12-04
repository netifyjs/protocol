import type { LobbyStat } from '../../../../entity/stat/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Player and room counts per lobby
 * @class
 */
export class LobbyStatsEvent extends PacketAdapter {
  /**
   * Counts, one entry per lobby
   */
  public readonly stats: readonly LobbyStat[]

  /**
   * @param stats counts, one entry per lobby
   */
  private constructor(stats: readonly LobbyStat[]) {
    super()

    this.stats = stats
  }

  /**
   * Counts for some lobbies
   * @param stats counts, one entry per lobby
   */
  public static of(stats: readonly LobbyStat[]): LobbyStatsEvent {
    return new LobbyStatsEvent(stats)
  }
}
