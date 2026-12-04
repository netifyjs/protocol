import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import type { GameState } from '../../game/index.ts'
import type { MasterPeer } from '../../peer/index.ts'
import { PlainGameList } from '../plain/index.ts'

/**
 * The list of a default lobby, capped the way Photon 5 caps it
 * @class
 */
export class LimitedGameList extends PlainGameList {
  /**
   * Subscribes a client unless both limits switch lists off
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   */
  public override subscribe(peer: MasterPeer, count: number): boolean {
    const settings = this.settings
    if (settings.limitGameList === 0 && settings.limitGameListUpdate === 0) {
      return false
    }

    return super.subscribe(peer, count)
  }

  /**
   * A capped list that prefers open games
   * @param peer who joined
   */
  public override snapshot(peer: MasterPeer): PhotonHashtable {
    const limit = this.settings.limitGameList
    const table = PhotonHashtable.of()
    if (limit === 0) return table

    const wanted = this.subscribers.get(peer) ?? 0
    const most = Math.min(
      wanted <= 0 || wanted > limit ? limit : wanted,
      this.games.size,
    )
    const picked =
      this.games.size <= most
        ? [...this.games.values()].filter(
            (game: GameState): boolean => game.listed,
          )
        : this.sampled(most)

    for (const game of picked) {
      PlainGameList.put(table, game)
    }

    return table
  }

  /**
   * Up to the update limit of changed games, and every removed one
   */
  protected override changes(): PhotonHashtable {
    const limit = this.settings.limitGameListUpdate
    const table = PhotonHashtable.of()
    if (limit === 0) {
      this.changed.clear()
      this.removed.clear()
      return table
    }

    for (const [id, game] of this.changed) {
      if (table.size >= limit) break

      this.changed.delete(id)
      if (game.listed) PlainGameList.put(table, game)
    }

    for (const id of this.removed) {
      table.set(PhotonValue.string(id), PlainGameList.gone())
    }

    this.removed.clear()
    return table
  }

  /**
   * Listed games from a random start, open ones first, then full, then closed
   * @param most how many to return
   */
  private sampled(most: number): GameState[] {
    const all = [...this.games.values()]
    const start = Math.floor(this.settings.random() * all.length)
    const open: GameState[] = []
    const full: GameState[] = []
    const closed: GameState[] = []

    for (let step = 0; step < all.length && open.length < most; step += 1) {
      const game = all[(start + step) % all.length]
      if (game?.listed !== true) continue

      if (!game.isOpen) closed.push(game)
      else if (game.playerCount >= game.maxPlayers) full.push(game)
      else open.push(game)
    }

    return [...open, ...full, ...closed].slice(0, most)
  }
}
