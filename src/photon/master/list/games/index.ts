import { GameProperty } from '../../../balancing/code/game/index.ts'
import { ErrorMessage } from '../../../balancing/code/message/index.ts'
import { MatchmakingMode } from '../../../balancing/code/matchmaking/index.ts'
import { GameListUpdateEvent } from '../../../balancing/packet/event/update/index.ts'
import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import type { GameServerContext } from '../../context/index.ts'
import { MasterFault } from '../../fault/index.ts'
import type { GameState } from '../../game/index.ts'
import type { MasterPeer } from '../../peer/index.ts'
import type { MasterSettings } from '../../settings/index.ts'

/**
 * What a random join looks for
 */
export type RandomQuery = {
  /**
   * Properties a game must have, or null
   */
  readonly filter: PhotonHashtable | null

  /**
   * One of the matchmaking modes
   */
  readonly mode: number

  /**
   * Filter for a SQL lobby, or null
   */
  readonly sql: string | null

  /**
   * User ids the requester wants seats for, or null
   */
  readonly users: readonly string[] | null
}

/**
 * The games of one lobby, in the order they were added
 * @class
 */
export abstract class GameList {
  /**
   * Players in the lobby's games, on their way and reserved included
   */
  public players: number

  /**
   * Every game by name
   */
  protected readonly games: Map<string, GameState>

  /**
   * Listed games that changed since the last update went out
   */
  protected readonly changed: Map<string, GameState>

  /**
   * Names of listed games that went away since the last update
   */
  protected readonly removed: Set<string>

  /**
   * Clients that get the list, with the game count each asked for
   */
  protected readonly subscribers: Map<MasterPeer, number>

  /**
   * Limits and the random source
   */
  protected readonly settings: MasterSettings

  /**
   * Where serial matching starts next, or null
   */
  private next: GameState | null

  /**
   * @param settings limits and the random source
   */
  public constructor(settings: MasterSettings) {
    this.players = 0
    this.games = new Map<string, GameState>()
    this.changed = new Map<string, GameState>()
    this.removed = new Set<string>()
    this.subscribers = new Map<MasterPeer, number>()
    this.settings = settings
    this.next = null
  }

  /**
   * The list entry that tells clients a game is gone
   */
  protected static gone(): PhotonValue {
    return PhotonValue.hashtable(
      PhotonHashtable.of().set(
        PhotonValue.byte(GameProperty.REMOVED),
        PhotonValue.bool(true),
      ),
    )
  }

  /**
   * How many games there are
   */
  public get size(): number {
    return this.games.size
  }

  /**
   * Clients on their way to any of the games
   */
  public get joining(): number {
    let joining = 0
    for (const game of this.games.values()) {
      joining += game.joiningCount
    }

    return joining
  }

  /**
   * A game by name, or null
   * @param id name of the game
   */
  public get(id: string): GameState | null {
    return this.games.get(id) ?? null
  }

  /**
   * Games on one Game Server
   * @param server who hosts them
   */
  public hosted(server: GameServerContext): GameState[] {
    return [...this.games.values()].filter(
      (game: GameState): boolean => game.server === server,
    )
  }

  /**
   * Takes a new game in
   * @param game what was created
   */
  public add(game: GameState): void {
    this.games.set(game.id, game)
    this.players += game.playerCount
  }

  /**
   * Takes a game out
   * @param game what's gone
   */
  public remove(game: GameState): void {
    if (this.next === game) this.next = this.following(game)

    this.players = Math.max(0, this.players - game.playerCount)
    this.games.delete(game.id)
    this.unlist(game)
    game.removed()
  }

  /**
   * Notes a game a Game Server report changed
   * @param game what changed
   * @param wasListed whether lobbies showed it before the report
   */
  public touched(game: GameState, wasListed: boolean): void {
    if (game.listed) {
      this.changed.set(game.id, game)
      this.removed.delete(game.id)
      return
    }

    if (!wasListed) return
    this.changed.delete(game.id)
    this.removed.add(game.id)
  }

  /**
   * Keeps the lobby's player total in step with a game
   * @param game whose count changed
   * @param before its count before the change
   */
  public counted(game: GameState, before: number): void {
    if (!this.games.has(game.id)) return

    this.players = Math.max(0, this.players + game.playerCount - before)
  }

  /**
   * Notes a game that random matching may or may no longer pick
   * @param game whose state flipped
   */
  public abstract joinable(game: GameState): void

  /**
   * Starts sending the list to a client, if this kind of list is sent
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   * @param filter properties listed games must have, or null
   */
  public abstract subscribe(
    peer: MasterPeer,
    count: number,
    filter: PhotonHashtable | null,
  ): boolean

  /**
   * Forgets every subscriber as the server stops
   */
  public close(): void {
    this.subscribers.clear()
  }

  /**
   * Stops sending the list to a client
   * @param peer who left the lobby
   */
  public unsubscribe(peer: MasterPeer): void {
    this.subscribers.delete(peer)
  }

  /**
   * The list a client gets right after joining the lobby
   * @param peer who joined
   */
  public snapshot(peer: MasterPeer): PhotonHashtable {
    const count = this.subscribers.get(peer) ?? 0
    const table = PhotonHashtable.of()

    for (const game of this.games.values()) {
      if (count > 0 && table.size >= count) break
      if (game.listed) GameList.put(table, game)
    }

    return table
  }

  /**
   * Sends what changed to everyone who gets the list
   */
  public publish(): void {
    if (this.changed.size + this.removed.size === 0) return

    const table = this.changes()
    if (table.size === 0) return

    const event = GameListUpdateEvent.of(table)
    for (const peer of this.subscribers.keys()) {
      peer.send(event)
    }
  }

  /**
   * A game for a random join, or null
   * @param peer who's asking
   * @param query what they're looking for
   */
  public random(peer: MasterPeer, query: RandomQuery): GameState | null {
    const all = [...this.games.values()]
    const start = this.start(all, query.mode)

    for (let step = 0; step < all.length; step += 1) {
      const index = (start + step) % all.length
      const game = all[index]
      if (game === undefined) continue
      if (!this.eligible(game, peer, query.users)) continue
      if (!game.matches(query.filter)) continue

      this.next = all[(index + 1) % all.length] ?? null
      return game
    }

    return null
  }

  /**
   * Games that pass a filter, as a list
   * @param query the filter
   */
  public abstract query(query: string): PhotonHashtable

  /**
   * Gives up seats nobody took, and returns the games left empty
   * @param before clock reading seats have to be newer than
   */
  public expire(before: number): GameState[] {
    const empty: GameState[] = []

    for (const game of this.games.values()) {
      if (game.joiningCount === 0) continue

      game.expire(before)
      if (game.playerCount - game.yetExpected <= 0) empty.push(game)
    }

    return empty
  }

  /**
   * Whether a random join may pick a game for a client
   * @param game the candidate
   * @param peer who's asking
   * @param users user ids the requester wants seats for, or null
   */
  public eligible(
    game: GameState,
    peer: MasterPeer,
    users: readonly string[] | null,
  ): boolean {
    if (!game.joinable || !game.supports(peer.transport)) return false
    if (!game.checkUserIdOnJoin) return true

    return (
      !game.contains(peer.userId) &&
      !game.bans(peer.userId) &&
      game.fits(peer.userId, users)
    )
  }

  /**
   * What .NET calls this kind of lobby
   */
  protected abstract get kind(): string

  /**
   * One of the lobby types
   */
  public abstract get type(): number

  /**
   * Puts a client on the list of subscribers
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   */
  protected watch(peer: MasterPeer, count: number): boolean {
    this.subscribers.set(peer, count)

    return true
  }

  /**
   * The fault a lobby without filters answers a query with
   */
  protected unqueryable(): MasterFault {
    return MasterFault.invalid(
      `${ErrorMessage.INVALID_LOBBY_TYPE}: ${this.kind}`,
    )
  }

  /**
   * Puts a game's list entry in a table
   * @param table where it goes
   * @param game what to show
   */
  protected static put(table: PhotonHashtable, game: GameState): void {
    table.set(PhotonValue.string(game.id), PhotonValue.hashtable(game.entry()))
  }

  /**
   * Stops tracking a removed game and queues its removal if it was listed
   * @param game what's gone
   */
  protected unlist(game: GameState): void {
    this.changed.delete(game.id)
    if (game.listed) this.removed.add(game.id)
  }

  /**
   * Everything that changed, emptied out of the pending sets
   */
  protected changes(): PhotonHashtable {
    const table = PhotonHashtable.of()

    for (const id of this.removed) {
      table.set(PhotonValue.string(id), GameList.gone())
    }

    for (const game of this.changed.values()) {
      if (game.listed) GameList.put(table, game)
    }

    this.changed.clear()
    this.removed.clear()
    return table
  }

  /**
   * Index a random join starts walking from
   * @param all every game in order
   * @param mode one of the matchmaking modes
   */
  private start(all: readonly GameState[], mode: number): number {
    if (mode === MatchmakingMode.RANDOM_MATCHING) {
      return Math.floor(this.settings.random() * all.length)
    }

    if (mode !== MatchmakingMode.SERIAL_MATCHING || this.next === null) {
      return 0
    }

    return Math.max(0, all.indexOf(this.next))
  }

  /**
   * The game added right after another, or null
   * @param game where to look from
   */
  private following(game: GameState): GameState | null {
    let found = false
    for (const candidate of this.games.values()) {
      if (found) return candidate

      found = candidate === game
    }

    return null
  }
}
