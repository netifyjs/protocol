import { LobbyType } from '../../../balancing/code/lobby/index.ts'
import type { GameState } from '../../game/index.ts'
import { PlainGameList } from '../plain/index.ts'

/**
 * The games of an async random lobby, which never sends lists
 * @class
 */
export class SilentGameList extends PlainGameList {
  /**
   * Subscribes nobody
   */
  public override subscribe(): boolean {
    return false
  }

  /**
   * Tracks no changes
   */
  public override touched(): void {
    return
  }

  /**
   * What .NET calls this kind of lobby
   */
  protected override get kind(): string {
    return 'AsyncRandomLobby'
  }

  /**
   * One of the lobby types
   */
  public override get type(): number {
    return LobbyType.ASYNC_RANDOM
  }

  /**
   * Queues no removal
   * @param game what's gone
   */
  protected override unlist(game: GameState): void {
    this.changed.delete(game.id)
  }
}
