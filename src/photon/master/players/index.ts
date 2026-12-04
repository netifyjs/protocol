import { FindFriendsOption } from '../../balancing/code/friends/index.ts'

/**
 * What the player cache needs to know about a game
 */
export type ActiveGame = {
  /**
   * Name of the game
   */
  readonly id: string

  /**
   * Whether its Game Server has reported it
   */
  readonly reported: boolean

  /**
   * Whether lobbies list it
   */
  readonly isVisible: boolean

  /**
   * Whether players may join
   */
  readonly isOpen: boolean
}

/**
 * Where friends were found
 */
export type FriendsFound = {
  /**
   * Whether each friend is online
   */
  readonly online: readonly boolean[]

  /**
   * Room of each friend, or an empty text
   */
  readonly rooms: readonly string[]
}

/**
 * What's known about one user
 */
type PlayerEntry = {
  /**
   * Whether a connection of theirs is on the Master
   */
  connected: boolean

  /**
   * Game they were last put in, or null
   */
  game: ActiveGame | null
}

/**
 * Remembers who's online and which game they're in
 * @class
 */
export class PlayerCache {
  /**
   * Everyone online, by user id
   */
  private readonly players: Map<string, PlayerEntry>

  /**
   * Starts with nobody online
   */
  public constructor() {
    this.players = new Map<string, PlayerEntry>()
  }

  /**
   * Notes a user who authenticated on the Master
   * @param userId who, or null
   */
  public connected(userId: string | null): void {
    if (userId === null || userId === '') return

    this.entry(userId).connected = true
  }

  /**
   * Notes a user whose Master connection closed
   * @param userId who, or null
   */
  public disconnected(userId: string | null): void {
    if (userId === null || userId === '') return

    const entry = this.players.get(userId)
    if (entry === undefined) return

    entry.connected = false
    if (entry.game === null) this.players.delete(userId)
  }

  /**
   * Notes the game a user was put in
   * @param userId who
   * @param game where they are now
   */
  public joined(userId: string, game: ActiveGame): void {
    if (userId === '') return

    this.entry(userId).game = game
  }

  /**
   * Notes a user who's in no game any more
   * @param userId who
   */
  public left(userId: string): void {
    const entry = this.players.get(userId)
    if (entry === undefined) return

    entry.game = null
    if (!entry.connected) this.players.delete(userId)
  }

  /**
   * Looks friends up, in the order asked
   * @param userIds who to look for
   * @param options bits that narrow which rooms are reported
   */
  public find(userIds: readonly string[], options: number): FriendsFound {
    const online: boolean[] = []
    const rooms: string[] = []

    for (const userId of userIds) {
      const entry = this.players.get(userId)
      const game = entry?.game ?? null

      online.push(entry !== undefined)
      rooms.push(
        game !== null && PlayerCache.reportable(game, options) ? game.id : '',
      )
    }

    return { online, rooms }
  }

  /**
   * Whether a game passes every option bit
   * @param game where a friend is
   * @param options bits that narrow which rooms are reported
   */
  private static reportable(game: ActiveGame, options: number): boolean {
    if (
      (options & FindFriendsOption.CREATED_ON_GAME_SERVER) !== 0 &&
      !game.reported
    ) {
      return false
    }

    if ((options & FindFriendsOption.VISIBLE) !== 0 && !game.isVisible) {
      return false
    }

    return (options & FindFriendsOption.OPEN) === 0 || game.isOpen
  }

  /**
   * The entry of a user, made on the spot if missing
   * @param userId who
   */
  private entry(userId: string): PlayerEntry {
    let entry = this.players.get(userId)
    if (entry === undefined) {
      entry = { connected: false, game: null }
      this.players.set(userId, entry)
    }

    return entry
  }
}
