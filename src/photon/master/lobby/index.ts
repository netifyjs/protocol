import { randomUUID } from 'node:crypto'

import { ErrorCode } from '../../balancing/code/error/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { LobbyType } from '../../balancing/code/lobby/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { GameListEvent } from '../../balancing/packet/event/list/index.ts'
import type { JoinGameRequest } from '../../balancing/packet/game/join/request/index.ts'
import { JoinGameResponse } from '../../balancing/packet/game/join/response/index.ts'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import type { GameUpdate } from '../../registry/index.ts'
import type { Timers } from '../../timers/index.ts'
import type { GameServerContext } from '../context/index.ts'
import { MasterFault } from '../fault/index.ts'
import { type GameHost, GameState, type Waiter } from '../game/index.ts'
import { ChannelGameList } from '../list/channel/index.ts'
import type { GameList, RandomQuery } from '../list/games/index.ts'
import { LimitedGameList } from '../list/limited/index.ts'
import { PlainGameList } from '../list/plain/index.ts'
import { SilentGameList } from '../list/silent/index.ts'
import { SqlGameList } from '../list/sql/index.ts'
import type { MasterPeer } from '../peer/index.ts'
import type { MasterSettings } from '../settings/index.ts'

/**
 * What a lobby needs from the application it belongs to
 */
export type LobbyHost = GameHost & {
  /**
   * Limits, intervals and the random source
   */
  readonly settings: MasterSettings

  /**
   * Holds the publish and timeout timers
   */
  readonly timers: Timers

  /**
   * A game of any lobby by name, or null
   * @param id name of the game
   */
  find(id: string): GameState | null

  /**
   * Makes a game known to the whole application
   * @param game what was created
   */
  track(game: GameState): void

  /**
   * Makes the application forget a game
   * @param game what's gone
   */
  forget(game: GameState): void
}

/**
 * A game a client asks to create
 */
export type Placement = {
  /**
   * Name for the game, or null
   */
  readonly name: string | null

  /**
   * Properties the game starts with, or null
   */
  readonly properties: PhotonHashtable | null

  /**
   * User ids to keep seats for, or null
   */
  readonly users: readonly string[] | null
}

/**
 * A join by name
 */
export type Entrance = Placement & {
  /**
   * One of the join modes
   */
  readonly mode: number

  /**
   * Whether the requester wants its user id checked
   */
  readonly checkUser: boolean
}

/**
 * Where a client is sent once it has a seat
 */
export type Seat = {
  /**
   * Name of the game
   */
  readonly game: string

  /**
   * Address of the Game Server
   */
  readonly address: string
}

/**
 * One lobby with its games and the clients that joined it
 * @class
 */
export class AppLobby {
  /**
   * Name of the lobby, empty for the default one
   */
  public readonly name: string

  /**
   * One of the lobby types
   */
  public readonly type: number

  /**
   * The lobby's games
   */
  public readonly list: GameList

  /**
   * Clients that joined the lobby
   */
  private readonly peers: Set<MasterPeer>

  /**
   * The application the lobby belongs to
   */
  private readonly host: LobbyHost

  /**
   * Sends changed games once it fires, or null
   */
  private publishing: Timer | null

  /**
   * Checks held seats once it fires, or null
   */
  private watching: Timer | null

  /**
   * @param name name of the lobby, empty for the default one
   * @param type one of the lobby types
   * @param host the application the lobby belongs to
   */
  public constructor(name: string, type: number, host: LobbyHost) {
    this.name = name
    this.type = type
    this.host = host
    this.list = AppLobby.games(type, host.settings)
    this.peers = new Set<MasterPeer>()
    this.publishing = null
    this.watching = null
  }

  /**
   * The kind of game list a lobby type keeps
   * @param type one of the lobby types
   * @param settings limits and the random source
   */
  private static games(type: number, settings: MasterSettings): GameList {
    switch (type) {
      case LobbyType.CHANNEL:
        return new ChannelGameList(settings)
      case LobbyType.SQL:
        return new SqlGameList(settings)
      case LobbyType.ASYNC_RANDOM:
        return new SilentGameList(settings)
      default:
        return settings.useLegacyLobbies
          ? new PlainGameList(settings)
          : new LimitedGameList(settings)
    }
  }

  /**
   * Clients in the lobby plus players in its games
   */
  public get peerCount(): number {
    return this.peers.size + this.list.players
  }

  /**
   * Games in the lobby, listed or not
   */
  public get gameCount(): number {
    return this.list.size
  }

  /**
   * Lets a client in, and returns the list it's sent, or null
   * @param peer who's joining
   * @param count most games the client wants, 0 for all
   * @param filter properties listed games must have, or null
   */
  public join(
    peer: MasterPeer,
    count: number,
    filter: PhotonHashtable | null,
  ): GameListEvent | null {
    const limit = this.host.settings.gameListLimit
    const capped = count > 0 && limit > 0 && count > limit ? limit : count
    const subscribed = this.list.subscribe(peer, capped, filter)

    this.peers.add(peer)
    return subscribed ? GameListEvent.of(this.list.snapshot(peer)) : null
  }

  /**
   * Lets a client out
   * @param peer who's leaving
   */
  public leave(peer: MasterPeer): void {
    this.list.unsubscribe(peer)
    this.peers.delete(peer)
  }

  /**
   * Creates a game and seats its creator
   * @param peer who's creating
   * @param placement name, properties and reserved users
   */
  public create(peer: MasterPeer, placement: Placement): Seat {
    const game = this.found(peer, placement)
    this.reserve(peer, game, placement.users, true)

    return this.seat(peer, game, placement.users)
  }

  /**
   * Seats a client in a game by name, or holds the join back
   * @param peer who's joining
   * @param request the request a held join is answered with later
   * @param entrance name, mode, properties and reserved users
   */
  public enter(
    peer: MasterPeer,
    request: JoinGameRequest,
    entrance: Entrance,
  ): Seat | null {
    const existing = this.list.get(entrance.name ?? '')
    const plain =
      entrance.mode === JoinMode.DEFAULT && !this.host.settings.allowAsyncJoin
    if (existing === null && plain) {
      throw MasterFault.of(
        ErrorCode.GAME_DOES_NOT_EXIST,
        ErrorMessage.GAME_ID_DOES_NOT_EXIST,
      )
    }

    const game = existing ?? this.found(peer, entrance)
    this.admit(peer, game, entrance, existing !== null)
    this.reserve(peer, game, entrance.users, existing === null)

    if (plain && !game.reported) {
      const waiter: Waiter = { peer, request }

      game.waiters.push(waiter)
      return null
    }

    return this.seat(peer, game, entrance.users)
  }

  /**
   * Seats a client in a game that fits, or returns null
   * @param peer who's joining
   * @param query what they're looking for
   */
  public random(peer: MasterPeer, query: RandomQuery): Seat | null {
    const game = this.list.size === 0 ? null : this.list.random(peer, query)

    return game === null ? null : this.seat(peer, game, null)
  }

  /**
   * Games that pass a filter, as a list
   * @param query the filter
   */
  public query(query: string): PhotonHashtable {
    return this.list.query(query)
  }

  /**
   * Lets go of what the game list holds
   */
  public close(): void {
    this.list.close()
  }

  /**
   * Creates a game from a Game Server's report
   * @param server who's reporting
   * @param update the first report
   */
  public adopt(server: GameServerContext, update: GameUpdate): GameState {
    const game = new GameState(update.game, this, server, this.host)
    if (update.maxPlayers !== null) game.maxPlayers = update.maxPlayers & 0xff

    this.host.track(game)
    this.list.add(game)
    return game
  }

  /**
   * Applies a Game Server's report to one of the lobby's games
   * @param game what the report is about
   * @param update what changed
   */
  public update(game: GameState, update: GameUpdate): void {
    const created = !game.reported
    const wasListed = game.listed
    const changed = game.update(update)

    if (created) this.welcome(game)
    if (!changed) return

    this.list.touched(game, wasListed)
    this.changed()
  }

  /**
   * Removes a game and answers everyone who waited for it
   * @param game what's gone
   */
  public remove(game: GameState): void {
    const waiters = game.waiters.splice(0)

    this.list.remove(game)
    this.host.forget(game)
    this.changed()

    for (const waiter of waiters) {
      waiter.peer.send(
        JoinGameResponse.failure(
          ErrorCode.GAME_DOES_NOT_EXIST,
          ErrorMessage.GAME_ID_DOES_NOT_EXIST,
        ).to(waiter.request),
      )
    }
  }

  /**
   * Removes every game a Game Server hosted
   * @param server who's gone
   */
  public abandon(server: GameServerContext): void {
    for (const game of this.list.hosted(server)) {
      this.remove(game)
    }
  }

  /**
   * Marks a Game Server's games as due for another report
   * @param server who reconnected
   */
  public expectReplication(server: GameServerContext): void {
    for (const game of this.list.hosted(server)) {
      game.expectsReplication = true
    }
  }

  /**
   * Removes the games a Game Server didn't report again
   * @param server who finished reporting
   */
  public finishReplication(server: GameServerContext): void {
    for (const game of this.list.hosted(server)) {
      if (game.expectsReplication) this.remove(game)
    }
  }

  /**
   * Keeps a closed game without its Game Server
   * @param game what's kept
   */
  public preserve(game: GameState): void {
    game.server = null
    game.preservedAt = this.host.clock()
  }

  /**
   * Creates a game on the Master
   * @param peer who's creating
   * @param placement name and properties
   */
  private found(peer: MasterPeer, placement: Placement): GameState {
    const name = placement.name
    const id = name === null || name === '' ? randomUUID() : name

    const server = this.host.balancer.pick(peer.transport)
    if (server === null) {
      throw MasterFault.of(
        ErrorCode.SERVER_FULL,
        ErrorMessage.FAILED_TO_GET_SERVER_INSTANCE,
      )
    }

    if (this.host.find(id) !== null) {
      throw MasterFault.of(
        ErrorCode.GAME_ID_ALREADY_EXISTS,
        ErrorMessage.GAME_ALREADY_EXISTS,
      )
    }

    const game = new GameState(id, this, server, this.host)
    if (placement.properties !== null) game.configure(placement.properties)

    this.host.track(game)
    this.list.add(game)
    this.changed()

    return game
  }

  /**
   * Runs the checks a join by name has to pass
   * @param peer who's joining
   * @param game where they want to go
   * @param entrance mode and user id check
   * @param existed whether the game was there before the request
   */
  private admit(
    peer: MasterPeer,
    game: GameState,
    entrance: Entrance,
    existed: boolean,
  ): void {
    if (game.bans(peer.userId)) {
      throw MasterFault.of(
        ErrorCode.JOIN_FAILED_FOUND_EXCLUDED_USER_ID,
        ErrorMessage.JOIN_FAILED_FOUND_EXCLUDED_USER_ID,
      )
    }

    if (!existed || entrance.mode > JoinMode.CREATE_IF_NOT_EXISTS) return

    if (game.full && !game.expects(peer.userId)) {
      throw MasterFault.of(ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL)
    }

    if (!game.isOpen) {
      throw MasterFault.of(ErrorCode.GAME_CLOSED, ErrorMessage.GAME_CLOSED)
    }

    if (entrance.checkUser && game.contains(peer.userId)) {
      throw MasterFault.of(
        ErrorCode.JOIN_FAILED_PEER_ALREADY_JOINED,
        ErrorMessage.USER_ALREADY_JOINED,
        peer.userId ?? '',
        entrance.mode,
      )
    }
  }

  /**
   * Checks that a requester and the users they bring all fit
   * @param peer who's asking
   * @param game where they want to go
   * @param users user ids to keep seats for, or null
   * @param created whether this request created the game
   */
  private reserve(
    peer: MasterPeer,
    game: GameState,
    users: readonly string[] | null,
    created: boolean,
  ): void {
    if (game.fits(peer.userId, users)) return
    if (created) this.remove(game)

    throw MasterFault.of(
      ErrorCode.SLOT_ERROR,
      'MaxPlayer value is not big enough to reserve players slots',
    )
  }

  /**
   * Holds a seat for a client and tells it where to go
   * @param peer who's getting the seat
   * @param game where the seat is
   * @param users user ids to keep seats for, or null
   */
  private seat(
    peer: MasterPeer,
    game: GameState,
    users: readonly string[] | null,
  ): Seat {
    game.seat(peer.userId)
    game.reserve(users)
    this.watch()

    return { game: game.id, address: game.address(peer) }
  }

  /**
   * Answers the joins that waited for a game's first report
   * @param game what was just reported
   */
  private welcome(game: GameState): void {
    for (const waiter of game.waiters.splice(0)) {
      waiter.peer.send(this.late(waiter, game).to(waiter.request))
    }
  }

  /**
   * The answer to a join that was held back
   * @param waiter who waited, and for what
   * @param game what was just reported
   */
  private late(waiter: Waiter, game: GameState): JoinGameResponse {
    try {
      const seat = this.seat(waiter.peer, game, waiter.request.expectedUsers)

      return JoinGameResponse.master(seat.address, null, null, 0)
    } catch (cause) {
      const fault = MasterFault.from(cause)

      return JoinGameResponse.failure(fault.code, fault.message)
    }
  }

  /**
   * Arms the one-shot timer that sends changed games
   */
  private changed(): void {
    if (this.publishing !== null) return

    this.publishing = this.host.timers.after(
      this.host.settings.gameChangesPublishInterval,
      (): void => {
        this.publishing = null
        this.list.publish()
      },
    )
  }

  /**
   * Arms the timer that gives up seats nobody took
   */
  private watch(): void {
    if (this.watching !== null) return

    this.watching = this.host.timers.after(
      this.host.settings.joinTimeoutCheckInterval,
      (): void => {
        this.watching = null
        this.expire()
      },
    )
  }

  /**
   * Gives up late seats and removes the games left empty
   */
  private expire(): void {
    const before = this.host.clock() - this.host.settings.joinTimeout

    for (const game of this.list.expire(before)) {
      this.remove(game)
    }

    if (this.list.joining > 0) this.watch()
  }
}
