import { LobbyType } from '../../balancing/code/lobby/index.ts'
import { TokenAuthority } from '../../crypto/token/authority/index.ts'
import type {
  GameServerInfo,
  GameUpdate,
  MasterFeed,
} from '../../registry/index.ts'
import type { Timers } from '../../timers/index.ts'
import { LoadBalancer } from '../balancer/index.ts'
import { GameServerContext } from '../context/index.ts'
import type { GameState } from '../game/index.ts'
import { LobbyDirectory } from '../lobbies/index.ts'
import type { AppLobby, LobbyHost } from '../lobby/index.ts'
import type { MasterPeer } from '../peer/index.ts'
import { PlayerCache } from '../players/index.ts'
import type { MasterSettings } from '../settings/index.ts'
import { ApplicationStats } from '../stats/app/index.ts'
import { LobbyStatistics } from '../stats/lobby/index.ts'

/**
 * The one application a Master serves, fed by its Game Servers
 * @class
 */
export class MasterApplication implements MasterFeed, LobbyHost {
  /**
   * Limits, intervals and the random source
   */
  public readonly settings: MasterSettings

  /**
   * Holds every timer of the Master
   */
  public readonly timers: Timers

  /**
   * Who's online and where
   */
  public readonly players: PlayerCache

  /**
   * Picks Game Servers
   */
  public readonly balancer: LoadBalancer

  /**
   * Reads the clock in ms
   */
  public readonly clock: () => number

  /**
   * Every lobby
   */
  public readonly lobbies: LobbyDirectory

  /**
   * Player and game counters
   */
  public readonly stats: ApplicationStats

  /**
   * Lobby statistics
   */
  public readonly lobbyStats: LobbyStatistics

  /**
   * Every game of every lobby, by name
   */
  private readonly games: Map<string, GameState>

  /**
   * Game Servers by id
   */
  private readonly servers: Map<string, GameServerContext>

  /**
   * Users banned everywhere, with the clock reading the ban ends at
   */
  private readonly banned: Map<string, number>

  /**
   * Closed games kept without a Game Server
   */
  private readonly preserved: Set<GameState>

  /**
   * @param settings limits, intervals and the random source
   * @param timers holds every timer of the Master
   */
  public constructor(settings: MasterSettings, timers: Timers) {
    this.settings = settings
    this.timers = timers
    this.clock = settings.clock
    this.players = new PlayerCache()
    this.balancer = new LoadBalancer(
      settings.weights,
      settings.priorityUpThreshold,
      settings.priorityDownThreshold,
      settings.random,
    )
    this.games = new Map<string, GameState>()
    this.servers = new Map<string, GameServerContext>()
    this.banned = new Map<string, number>()
    this.preserved = new Set<GameState>()
    this.lobbies = new LobbyDirectory(this)
    this.stats = new ApplicationStats(settings.appStatsPublishInterval, timers)
    this.lobbyStats = new LobbyStatistics(
      this.lobbies,
      settings.lobbyStatsLimit,
      settings.lobbyStatsPublishInterval,
      timers,
    )

    if (settings.preservesGames && settings.gameExpiryCheckPeriod > 0) {
      timers.every(settings.gameExpiryCheckPeriod, (): void => {
        this.expire()
      })
    }
  }

  /**
   * Closes every lobby as the server stops
   */
  public shutdown(): void {
    for (const lobby of this.lobbies.all()) {
      lobby.close()
    }
  }

  /**
   * A game of any lobby by name, or null
   * @param id name of the game
   */
  public find(id: string): GameState | null {
    return this.games.get(id) ?? null
  }

  /**
   * Makes a game known to the whole application
   * @param game what was created
   */
  public track(game: GameState): void {
    this.games.set(game.id, game)
  }

  /**
   * Forgets a game that was removed from its lobby
   * @param game what's gone
   */
  public forget(game: GameState): void {
    this.games.delete(game.id)
    this.preserved.delete(game)
    this.unhost(game)
  }

  /**
   * Shuts a user out of the whole application for a while
   * @param userId who
   */
  public ban(userId: string): void {
    const lifetime = this.settings.token?.lifetime ?? TokenAuthority.LIFETIME

    this.banned.set(userId, this.clock() + lifetime * 2000)
  }

  /**
   * Whether a user is shut out right now
   * @param userId who, or null
   */
  public blocked(userId: string | null): boolean {
    if (userId === null) return false

    const until = this.banned.get(userId)
    if (until === undefined) return false
    if (until > this.clock()) return true

    this.banned.delete(userId)
    return false
  }

  /**
   * The lobby an operation runs in
   * @param peer who's asking
   * @param name lobby the request names, or null
   * @param type lobby type the request names
   */
  public lobby(peer: MasterPeer, name: string | null, type: number): AppLobby {
    if ((name === null || name === '') && peer.lobby !== null) {
      return peer.lobby
    }

    return this.lobbies.resolve(name, type)
  }

  /**
   * Notes a client that authenticated
   * @param peer who's in
   */
  public attach(peer: MasterPeer): void {
    this.players.connected(peer.userId)
  }

  /**
   * Takes a client out of its lobby
   * @param peer who's leaving
   */
  public leave(peer: MasterPeer): void {
    peer.lobby?.leave(peer)
    peer.lobby = null
  }

  /**
   * Forgets a client whose connection closed
   * @param peer who's gone
   */
  public detach(peer: MasterPeer): void {
    this.leave(peer)
    this.players.disconnected(peer.userId)
    this.lobbyStats.unsubscribe(peer)
    this.stats.disconnected(peer)
  }

  /**
   * Announces a Game Server, again after every reconnect
   * @param server who's reporting
   */
  public register(server: GameServerInfo): void {
    const known = this.servers.get(server.id)
    const context = known ?? new GameServerContext(server)

    this.servers.set(server.id, context)
    this.timers.cancel(context.removal)
    context.removal = null
    context.info = server
    context.attached = true
    if (known !== undefined) this.awaitReplication(context)

    if (server.state === GameServerContext.OFFLINE) {
      this.drop(context)
      return
    }

    this.balancer.add(context)
    this.account(context)
  }

  /**
   * Reports a new load level or state
   * @param server who's reporting
   */
  public load(server: GameServerInfo): void {
    const context = this.servers.get(server.id)
    if (context === undefined) {
      this.register(server)
      return
    }

    context.info = server
    if (server.state === GameServerContext.OFFLINE) {
      this.drop(context)
      return
    }

    this.balancer.changed()
    this.account(context)
  }

  /**
   * Reports a game that was created or changed
   * @param serverId who's reporting
   * @param update what changed
   */
  public update(serverId: string, update: GameUpdate): void {
    const context = this.servers.get(serverId)
    if (context === undefined) return

    const known = this.find(update.game)
    if (known === null && !update.reinitialize) return
    if (known !== null && known.server !== context) return

    const game =
      known ??
      this.lobbies
        .resolve(update.lobby, update.lobbyType)
        .adopt(context, update)

    game.lobby.update(game, update)
    if (game.accounted === null) context.games += 1

    context.players += game.actors - (game.accounted ?? 0)
    game.accounted = game.actors
    this.account(context)
  }

  /**
   * Reports a game that's gone
   * @param serverId who's reporting
   * @param _application application the game belonged to
   * @param _version version of that application
   * @param game name of the game
   */
  public remove(
    serverId: string,
    _application: string,
    _version: string,
    game: string,
  ): void {
    const state = this.find(game)
    const context = this.servers.get(serverId)
    if (state === null || context === undefined) return
    if (state.server !== context) return

    if (!this.preserves(state)) {
      state.lobby.remove(state)
      return
    }

    this.unhost(state)
    state.lobby.preserve(state)
    this.preserved.add(state)
  }

  /**
   * Says every game still alive has been reported again
   * @param serverId who's reporting
   */
  public replicated(serverId: string): void {
    const context = this.servers.get(serverId)
    if (context === undefined) return

    this.timers.cancel(context.watchdog)
    context.watchdog = null

    for (const lobby of this.lobbies.all()) {
      lobby.finishReplication(context)
    }
  }

  /**
   * Says a Game Server is gone, and starts its grace period
   * @param serverId who left
   */
  public unregister(serverId: string): void {
    const context = this.servers.get(serverId)
    if (context === undefined) return

    context.attached = false
    this.balancer.changed()
    this.timers.cancel(context.removal)
    context.removal = this.timers.after(this.settings.contextTtl, (): void => {
      context.removal = null
      this.drop(context)
    })
  }

  /**
   * Whether a closed game is kept without its Game Server
   * @param game what closed
   */
  private preserves(game: GameState): boolean {
    return (
      this.settings.preservesGames &&
      game.lobby.type === LobbyType.ASYNC_RANDOM &&
      game.preservable
    )
  }

  /**
   * Marks a reconnected server's games as due for another report
   * @param context who reconnected
   */
  private awaitReplication(context: GameServerContext): void {
    for (const lobby of this.lobbies.all()) {
      lobby.expectReplication(context)
    }

    this.timers.cancel(context.watchdog)
    context.watchdog = this.timers.after(
      this.settings.replicationFinishCheckInterval,
      (): void => {
        this.replicated(context.id)
      },
    )
  }

  /**
   * Removes a Game Server and every game on it
   * @param context who's gone for good
   */
  private drop(context: GameServerContext): void {
    this.timers.cancel(context.removal)
    this.timers.cancel(context.watchdog)
    context.removal = null
    context.watchdog = null
    context.attached = false

    this.servers.delete(context.id)
    this.balancer.remove(context)
    for (const lobby of this.lobbies.all()) {
      lobby.abandon(context)
    }

    this.stats.report(context, 0, 0)
  }

  /**
   * Takes a game out of its Game Server's counts
   * @param game what's leaving the server
   */
  private unhost(game: GameState): void {
    const context = game.server
    if (context === null || game.accounted === null) return

    context.games -= 1
    context.players -= game.accounted
    game.accounted = null
    if (this.servers.get(context.id) === context) this.account(context)
  }

  /**
   * Passes a Game Server's counts on to the statistics
   * @param context whose counts changed
   */
  private account(context: GameServerContext): void {
    this.stats.report(
      context,
      context.info.peerCount ?? context.players,
      context.info.gameCount ?? context.games,
    )
  }

  /**
   * Removes kept games nobody came back to
   */
  private expire(): void {
    const before = this.clock() - this.settings.gameExpiryCheckPeriod

    for (const game of [...this.preserved]) {
      if (game.server !== null) {
        this.preserved.delete(game)
        game.preservedAt = null
      } else if ((game.preservedAt ?? 0) < before) {
        game.lobby.remove(game)
      }
    }
  }
}
