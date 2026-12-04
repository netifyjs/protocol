import { LobbyType } from '../../../balancing/code/lobby/index.ts'
import type { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import type { MasterPeer } from '../../peer/index.ts'
import { GameList } from '../games/index.ts'

/**
 * The games of a default lobby, sent whole to everyone in it
 * @class
 */
export class PlainGameList extends GameList {
  /**
   * Keeps nothing extra for random matching
   */
  public override joinable(): void {
    return
  }

  /**
   * Starts sending the list to a client
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   */
  public override subscribe(peer: MasterPeer, count: number): boolean {
    return this.watch(peer, count)
  }

  /**
   * Refuses, as filters need a SQL lobby
   */
  public override query(): PhotonHashtable {
    throw this.unqueryable()
  }

  /**
   * What .NET calls this kind of lobby
   */
  protected override get kind(): string {
    return 'Default'
  }

  /**
   * One of the lobby types
   */
  public override get type(): number {
    return LobbyType.DEFAULT
  }
}
