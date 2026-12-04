import { LobbyType } from '../../../balancing/code/lobby/index.ts'
import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import { MasterFault } from '../../fault/index.ts'
import type { GameState } from '../../game/index.ts'
import type { MasterPeer } from '../../peer/index.ts'
import type { MasterSettings } from '../../settings/index.ts'
import { SqlError } from '../../sql/error/index.ts'
import { SqlRemote } from '../../sql/remote/index.ts'
import type { SqlStore } from '../../sql/store/index.ts'
import { SqlTable } from '../../sql/table/index.ts'
import { type SqlValue, SqlValues } from '../../sql/value/index.ts'
import { GameList, type RandomQuery } from '../games/index.ts'

/**
 * The games of a SQL lobby, found by filters over C0 to C9
 * @class
 */
export class SqlGameList extends GameList {
  /**
   * Most filters one random join may carry
   */
  private static readonly QUERIES: number = 3

  /**
   * Property names of the ten columns
   */
  private static readonly COLUMNS: readonly PhotonValue[] = Array.from<
    unknown,
    PhotonValue
  >({ length: 10 }, (_: unknown, index: number): PhotonValue =>
    PhotonValue.string(`C${String(index)}`),
  )

  /**
   * Most compiled filters a lobby keeps
   */
  private static readonly STATEMENTS: number = 256

  /**
   * Joinable games as filters see them
   */
  private readonly table: SqlStore

  /**
   * @param settings limits and the random source
   */
  public constructor(settings: MasterSettings) {
    super(settings)

    this.table = SqlGameList.store(settings.limitSqlFilterTime)
  }

  /**
   * Where the games go, in this thread unless filters have a time budget
   * @param budget longest a filter may run in ms, 0 for no limit
   */
  private static store(budget: number): SqlStore {
    const width = SqlGameList.COLUMNS.length

    return budget > 0
      ? new SqlRemote(width, SqlGameList.STATEMENTS, budget)
      : new SqlTable(width, SqlGameList.STATEMENTS)
  }

  /**
   * The columns of a game as filters see them
   * @param game what to show
   */
  private static columns(game: GameState): SqlValue[] {
    return SqlGameList.COLUMNS.map<SqlValue>((name: PhotonValue): SqlValue =>
      SqlValues.of(game.properties.get(name)),
    )
  }

  /**
   * Takes a new game in
   * @param game what was created
   */
  public override add(game: GameState): void {
    super.add(game)

    if (game.joinable) this.table.insert(game.id, SqlGameList.columns(game))
  }

  /**
   * Takes a game out
   * @param game what's gone
   */
  public override remove(game: GameState): void {
    this.table.delete(game.id)
    super.remove(game)
  }

  /**
   * Notes a changed game and refreshes its columns
   * @param game what changed
   * @param wasListed whether lobbies showed it before the report
   */
  public override touched(game: GameState, wasListed: boolean): void {
    if (this.settings.useLegacyLobbies) super.touched(game, wasListed)

    if (game.joinable) this.table.update(game.id, SqlGameList.columns(game))
  }

  /**
   * Makes a game findable, or hides it
   * @param game whose state flipped
   */
  public override joinable(game: GameState): void {
    this.table.delete(game.id)
    if (!game.joinable || !this.games.has(game.id)) return

    this.table.insert(game.id, SqlGameList.columns(game))
  }

  /**
   * Lets go of the database
   */
  public override close(): void {
    super.close()
    this.table.close()
  }

  /**
   * Subscribes a client in legacy mode alone
   * @param peer who joined the lobby
   * @param count most games the client wants, 0 for all
   */
  public override subscribe(peer: MasterPeer, count: number): boolean {
    return this.settings.useLegacyLobbies && this.watch(peer, count)
  }

  /**
   * The first game that passes one of up to three filters, or null
   * @param peer who's asking
   * @param query what they're looking for
   */
  public override random(
    peer: MasterPeer,
    query: RandomQuery,
  ): GameState | null {
    if (this.games.size === 0) return null

    const text = query.sql
    if (text === null || text === '') {
      return this.first(this.games.values(), peer, query.users)
    }

    const parts = (text.endsWith(';') ? text.slice(0, -1) : text).split(';')
    if (parts.length > SqlGameList.QUERIES) {
      throw MasterFault.invalid(
        `Max queries allowed: ${String(SqlGameList.QUERIES)}`,
      )
    }

    for (const part of parts) {
      if (part === '') continue

      const game = this.match(part, peer, query.users)
      if (game !== null) return game
    }

    return null
  }

  /**
   * Games that pass a filter, as a list
   * @param query the filter
   */
  public override query(query: string): PhotonHashtable {
    const table = PhotonHashtable.of()
    if (this.games.size === 0) return table

    const limit = this.settings.limitSqlFilterResults
    const statement = limit <= 0 ? query : `${query} LIMIT ${String(limit)}`

    for (const id of this.found(statement)) {
      if (typeof id !== 'string') {
        throw MasterFault.internal('Specified cast is not valid.')
      }

      const game = this.get(id)
      if (game !== null) GameList.put(table, game)
    }

    return table
  }

  /**
   * What .NET calls this kind of lobby
   */
  protected override get kind(): string {
    return 'SqlLobby'
  }

  /**
   * One of the lobby types
   */
  public override get type(): number {
    return LobbyType.SQL
  }

  /**
   * Queues a removal in legacy mode alone
   * @param game what's gone
   */
  protected override unlist(game: GameState): void {
    if (this.settings.useLegacyLobbies) super.unlist(game)
  }

  /**
   * The first of some games a client may be sent to, or null
   * @param games candidates in order
   * @param peer who's asking
   * @param users user ids the requester wants seats for, or null
   */
  private first(
    games: Iterable<GameState>,
    peer: MasterPeer,
    users: readonly string[] | null,
  ): GameState | null {
    for (const game of games) {
      if (this.eligible(game, peer, users)) return game
    }

    return null
  }

  /**
   * The first game one filter finds that a client may be sent to, or null
   * @param filter one of the filters of a random join
   * @param peer who's asking
   * @param users user ids the requester wants seats for, or null
   */
  private match(
    filter: string,
    peer: MasterPeer,
    users: readonly string[] | null,
  ): GameState | null {
    for (let offset = 0; ; offset += 1) {
      const id = this.found(`${filter} LIMIT 1 OFFSET ${String(offset)}`)[0]
      if (id === undefined || id === '') return null
      if (typeof id !== 'string') {
        throw MasterFault.internal(
          `Unable to cast object of type '${SqlGameList.boxed(id)}' to type 'System.String'.`,
        )
      }

      const game = this.get(id)
      if (game === null) return null
      if (this.eligible(game, peer, users)) return game
    }
  }

  /**
   * What .NET calls the type a value comes back as
   * @param value anything but text
   */
  private static boxed(value: bigint | number | Uint8Array | null): string {
    if (value === null) return 'System.DBNull'
    if (value instanceof Uint8Array) return 'System.Byte[]'

    return typeof value === 'bigint' ? 'System.Int64' : 'System.Double'
  }

  /**
   * The first column of every row a statement yields
   * @param tail what follows SELECT Id FROM Game WHERE
   */
  private found(tail: string): SqlValue[] {
    try {
      return this.table.find(tail)
    } catch (cause) {
      if (!(cause instanceof SqlError)) throw cause

      throw MasterFault.invalid('{0}', `${cause.stock}\r\n${cause.message}`)
    }
  }
}
