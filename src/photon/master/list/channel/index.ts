import { GameProperty } from '../../../balancing/code/game/index.ts'
import { LobbyType } from '../../../balancing/code/lobby/index.ts'
import { GameListUpdateEvent } from '../../../balancing/packet/event/update/index.ts'
import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import type { GameState } from '../../game/index.ts'
import type { MasterPeer } from '../../peer/index.ts'
import type { MasterSettings } from '../../settings/index.ts'
import { GameList, type RandomQuery } from '../games/index.ts'

/**
 * The listed games that have every property of one filter
 * @class
 */
export class GameChannel {
  /**
   * Properties a game must have
   */
  private readonly filter: PhotonHashtable

  /**
   * Games in the channel, in the order they got in
   */
  private readonly games: Map<string, GameState>

  /**
   * Names of games that changed since the last update
   */
  private readonly changed: Set<string>

  /**
   * Names of games that dropped out since the last update
   */
  private readonly removed: Set<string>

  /**
   * Clients by the game count they asked for
   */
  private readonly subscriptions: Map<number, Set<MasterPeer>>

  /**
   * @param filter properties a game must have
   * @param games every game of the lobby
   */
  public constructor(filter: PhotonHashtable, games: Iterable<GameState>) {
    this.filter = filter
    this.games = new Map<string, GameState>()
    this.changed = new Set<string>()
    this.removed = new Set<string>()
    this.subscriptions = new Map<number, Set<MasterPeer>>()

    for (const game of games) {
      if (game.listed && game.matches(filter)) this.games.set(game.id, game)
    }
  }

  /**
   * Adds a client to the channel
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   */
  public subscribe(peer: MasterPeer, count: number): void {
    const peers = this.subscriptions.get(count) ?? new Set<MasterPeer>()

    peers.add(peer)
    this.subscriptions.set(count, peers)
  }

  /**
   * Takes a client off the channel
   * @param peer who left the lobby
   * @param count the game count they asked for
   */
  public unsubscribe(peer: MasterPeer, count: number): void {
    this.subscriptions.get(count)?.delete(peer)
  }

  /**
   * Notes a listed game that changed
   * @param game what changed
   */
  public updated(game: GameState): void {
    if (!game.matches(this.filter)) {
      this.dropped(game)
      return
    }

    this.games.set(game.id, game)
    this.changed.add(game.id)
    this.removed.delete(game.id)
  }

  /**
   * Notes a game that's gone or no longer listed
   * @param game what dropped out
   */
  public dropped(game: GameState): void {
    if (!this.games.has(game.id)) return

    this.removed.add(game.id)
    this.changed.delete(game.id)
  }

  /**
   * Sends each client the changes inside its window
   */
  public publish(): void {
    if (this.removed.size + this.changed.size === 0) return

    for (const [count, peers] of this.subscriptions) {
      const table = count === 0 ? this.changes() : this.window(count)
      if (table.size === 0) continue

      const event = GameListUpdateEvent.of(table)
      for (const peer of peers) {
        peer.send(event)
      }
    }

    for (const id of this.removed) {
      this.games.delete(id)
    }

    this.changed.clear()
    this.removed.clear()
  }

  /**
   * The list a client gets right after joining
   * @param count most games the client wants, 0 for all
   */
  public snapshot(count: number): PhotonHashtable {
    const most = count <= 0 ? this.games.size : count
    const table = PhotonHashtable.of()

    let seen = 0
    for (const game of this.games.values()) {
      if (game.listed) GameChannel.put(table, game)

      seen += 1
      if (seen === most) break
    }

    return table
  }

  /**
   * The list entry that tells clients a game is gone
   */
  private static gone(): PhotonValue {
    return PhotonValue.hashtable(
      PhotonHashtable.of().set(
        PhotonValue.byte(GameProperty.REMOVED),
        PhotonValue.bool(true),
      ),
    )
  }

  /**
   * Puts a game's list entry in a table
   * @param table where it goes
   * @param game what to show
   */
  private static put(table: PhotonHashtable, game: GameState): void {
    table.set(PhotonValue.string(game.id), PhotonValue.hashtable(game.entry()))
  }

  /**
   * Every change, for clients that asked for all games
   */
  private changes(): PhotonHashtable {
    const table = PhotonHashtable.of()

    for (const id of this.removed) {
      table.set(PhotonValue.string(id), GameChannel.gone())
    }

    for (const id of this.changed) {
      const game = this.games.get(id)
      if (game !== undefined) GameChannel.put(table, game)
    }

    return table
  }

  /**
   * Changes among the first games, and the games that move up
   * @param count how many games the client sees
   */
  private window(count: number): PhotonHashtable {
    const table = PhotonHashtable.of()
    const games = [...this.games.values()]

    let gone = 0
    for (const game of games.slice(0, count)) {
      if (this.removed.has(game.id)) {
        table.set(PhotonValue.string(game.id), GameChannel.gone())
        gone += 1
      } else if (this.changed.has(game.id)) {
        GameChannel.put(table, game)
      }
    }

    for (const game of games.slice(count)) {
      if (gone === 0) break
      if (this.removed.has(game.id)) continue

      GameChannel.put(table, game)
      gone -= 1
    }

    return table
  }
}

/**
 * Where a client of a channel lobby gets its list from
 */
type ChannelSeat = {
  /**
   * The channel of the client's filter
   */
  readonly channel: GameChannel

  /**
   * The game count the client asked for
   */
  readonly count: number
}

/**
 * The games of a channel lobby, listed per property filter
 * @class
 */
export class ChannelGameList extends GameList {
  /**
   * Channels by what their filter holds
   */
  private readonly channels: Map<string, GameChannel>

  /**
   * Channel and game count of each client
   */
  private readonly seats: Map<MasterPeer, ChannelSeat>

  /**
   * @param settings limits and the random source
   */
  public constructor(settings: MasterSettings) {
    super(settings)

    this.channels = new Map<string, GameChannel>()
    this.seats = new Map<MasterPeer, ChannelSeat>()
  }

  /**
   * Text that's equal for equal filters
   * @param filter properties a game must have
   */
  private static key(filter: PhotonHashtable): string {
    return [...filter.entries()]
      .map<string>(
        ([key, value]: readonly [PhotonValue, PhotonValue]): string =>
          `${key.identity ?? '?'}=${value.identity ?? '?'}`,
      )
      .sort()
      .join('|')
  }

  /**
   * Puts a client on the channel of its filter
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   * @param filter properties listed games must have, or null
   */
  public override subscribe(
    peer: MasterPeer,
    count: number,
    filter: PhotonHashtable | null,
  ): boolean {
    const properties = filter ?? PhotonHashtable.of()
    const key = ChannelGameList.key(properties)
    const channel =
      this.channels.get(key) ?? new GameChannel(properties, this.games.values())
    const seat: ChannelSeat = { channel, count: Math.max(0, count) }

    this.channels.set(key, channel)
    this.unsubscribe(peer)
    this.seats.set(peer, seat)
    channel.subscribe(peer, seat.count)

    return true
  }

  /**
   * Takes a client off its channel
   * @param peer who left the lobby
   */
  public override unsubscribe(peer: MasterPeer): void {
    const seat = this.seats.get(peer)
    if (seat === undefined) return

    seat.channel.unsubscribe(peer, seat.count)
    this.seats.delete(peer)
  }

  /**
   * The list of the client's channel
   * @param peer who joined
   */
  public override snapshot(peer: MasterPeer): PhotonHashtable {
    const seat = this.seats.get(peer)

    return seat?.channel.snapshot(seat.count) ?? PhotonHashtable.of()
  }

  /**
   * Tells every channel about a changed game
   * @param game what changed
   * @param wasListed whether lobbies showed it before the report
   */
  public override touched(game: GameState, wasListed: boolean): void {
    if (!game.listed && !wasListed) return

    for (const channel of this.channels.values()) {
      if (game.listed) channel.updated(game)
      else channel.dropped(game)
    }
  }

  /**
   * Lets every channel send its changes
   */
  public override publish(): void {
    for (const channel of this.channels.values()) {
      channel.publish()
    }
  }

  /**
   * The first game in order that's open, listed, not full and fits the filter
   * @param peer who's asking
   * @param query what they're looking for
   */
  public override random(
    peer: MasterPeer,
    query: RandomQuery,
  ): GameState | null {
    for (const game of this.games.values()) {
      if (!game.isOpen || !game.listed || game.full) continue
      if (!game.matches(query.filter)) continue
      if (game.checkUserIdOnJoin && !this.admits(game, peer, query.users)) {
        continue
      }

      return game
    }

    return null
  }

  /**
   * Keeps nothing extra for random matching
   */
  public override joinable(): void {
    return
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
    return 'ChannelLobby'
  }

  /**
   * One of the lobby types
   */
  public override get type(): number {
    return LobbyType.CHANNEL
  }

  /**
   * Tells every channel a game is gone
   * @param game what's gone
   */
  protected override unlist(game: GameState): void {
    for (const channel of this.channels.values()) {
      channel.dropped(game)
    }
  }

  /**
   * Whether a game that checks user ids takes a client
   * @param game the candidate
   * @param peer who's asking
   * @param users user ids the requester wants seats for, or null
   */
  private admits(
    game: GameState,
    peer: MasterPeer,
    users: readonly string[] | null,
  ): boolean {
    return (
      !game.contains(peer.userId) &&
      !game.bans(peer.userId) &&
      game.fits(peer.userId, users)
    )
  }
}
