import { ByteBuf } from '@netifyjs/netify'

import { GameProperty } from '../../balancing/code/game/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import type { JoinGameRequest } from '../../balancing/packet/game/join/request/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Protocol18 } from '../../binary/v18/index.ts'
import { type PhotonData, PhotonValue } from '../../binary/value/index.ts'
import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import type { ExcludedUser, GameUpdate } from '../../registry/index.ts'
import type { LoadBalancer } from '../balancer/index.ts'
import type { GameServerContext } from '../context/index.ts'
import { PropertyEquality } from '../equality/index.ts'
import type { AppLobby } from '../lobby/index.ts'
import type { MasterPeer } from '../peer/index.ts'
import type { ActiveGame, PlayerCache } from '../players/index.ts'
import { WellKnownProperties } from '../wellknown/index.ts'

/**
 * What a game needs from the application it lives in
 */
export type GameHost = {
  /**
   * Who's online and where
   */
  readonly players: PlayerCache

  /**
   * Picks Game Servers
   */
  readonly balancer: LoadBalancer

  /**
   * Reads the clock in ms
   */
  readonly clock: () => number

  /**
   * Shuts a user out of the whole application
   * @param userId who
   */
  ban(userId: string): void
}

/**
 * A client on its way to a game
 */
type JoiningPeer = {
  /**
   * Who, empty for nobody in particular
   */
  readonly userId: string

  /**
   * Clock reading from the moment the seat was given
   */
  readonly since: number
}

/**
 * A join waiting for the game's first report
 */
export type Waiter = {
  /**
   * Who's waiting
   */
  readonly peer: MasterPeer

  /**
   * What they asked for
   */
  readonly request: JoinGameRequest
}

/**
 * Everything a Master knows about one game
 * @class
 */
export class GameState implements ActiveGame {
  /**
   * Reason code of a user banned from one game
   */
  private static readonly BANNED: number = 1

  /**
   * Reason code of a user banned from every game
   */
  private static readonly GLOBAL_BANNED: number = 2

  /**
   * Reads what Game Servers report
   */
  private static readonly protocol: Protocol18 = new Protocol18()

  /**
   * What .NET calls each transport
   */
  private static readonly TRANSPORTS: ReadonlyMap<number, string> = new Map<
    number,
    string
  >([
    [ConnectionProtocol.UDP, 'Udp'],
    [ConnectionProtocol.TCP, 'Tcp'],
    [ConnectionProtocol.WEB_SOCKET, 'WebSocket'],
    [ConnectionProtocol.WEB_SOCKET_SECURE, 'SecureWebSocket'],
  ])

  /**
   * Name of the game
   */
  public readonly id: string

  /**
   * Lobby the game was created in
   */
  public readonly lobby: AppLobby

  /**
   * Game Server the game is on, or null
   */
  public server: GameServerContext | null

  /**
   * Most players allowed, 0 for no limit
   */
  public maxPlayers: number

  /**
   * Whether players may join
   */
  public isOpen: boolean

  /**
   * Whether lobbies list it
   */
  public isVisible: boolean

  /**
   * Whether its Game Server has reported it
   */
  public reported: boolean

  /**
   * Whether user ids must be unique in it
   */
  public checkUserIdOnJoin: boolean

  /**
   * Whether it outlives its players
   */
  public isPersistent: boolean

  /**
   * Whether it still has to be reported again after a reconnect
   */
  public expectsReplication: boolean

  /**
   * Whether random matching may pick it
   */
  public joinable: boolean

  /**
   * Clock reading from the moment it was kept without a server, or null
   */
  public preservedAt: number | null

  /**
   * Players last counted on its Game Server, or null
   */
  public accounted: number | null

  /**
   * Properties lobbies and filters see
   */
  public readonly properties: PhotonHashtable

  /**
   * Joins waiting for the first report
   */
  public readonly waiters: Waiter[]

  /**
   * Users the Game Server banned from it
   */
  public readonly excluded: ExcludedUser[]

  /**
   * Players the Game Server counts as connected
   */
  private actorCount: number

  /**
   * Players the Game Server counts as away
   */
  private inactiveCount: number

  /**
   * Clients on their way
   */
  private joining: JoiningPeer[]

  /**
   * User ids connected on the Game Server
   */
  private readonly active: string[]

  /**
   * User ids away with a seat kept
   */
  private readonly inactive: string[]

  /**
   * User ids with a seat reserved
   */
  private expected: string[]

  /**
   * The application it lives in
   */
  private readonly host: GameHost

  /**
   * @param id name of the game
   * @param lobby lobby the game is created in
   * @param server Game Server the game goes on, or null
   * @param host the application it lives in
   */
  public constructor(
    id: string,
    lobby: AppLobby,
    server: GameServerContext | null,
    host: GameHost,
  ) {
    this.id = id
    this.lobby = lobby
    this.server = server
    this.host = host
    this.maxPlayers = 0
    this.isOpen = true
    this.isVisible = true
    this.reported = false
    this.checkUserIdOnJoin = false
    this.isPersistent = false
    this.expectsReplication = false
    this.preservedAt = null
    this.accounted = null
    this.properties = PhotonHashtable.of()
    this.waiters = []
    this.excluded = []
    this.actorCount = 0
    this.inactiveCount = 0
    this.joining = []
    this.active = []
    this.inactive = []
    this.expected = []
    this.joinable = this.computeJoinable()
  }

  /**
   * A value a Game Server sent as bytes
   * @param bytes one GpBinary 1.8 value
   */
  private static decode(bytes: Uint8Array): PhotonValue {
    return GameState.protocol.readValue(ByteBuf.wrap(bytes))
  }

  /**
   * The key an array item stands for, or null
   * @param item one item of a key list
   */
  private static identity(item: PhotonData): string | null {
    if (item instanceof PhotonValue) return item.identity

    return typeof item === 'string' ? PhotonValue.string(item).identity : null
  }

  /**
   * Players the Master counts, on their way and reserved included
   */
  public get playerCount(): number {
    return (
      this.actorCount +
      this.inactiveCount +
      this.joining.length +
      this.yetExpected
    )
  }

  /**
   * Reserved users who are nowhere near the game yet
   */
  public get yetExpected(): number {
    return this.expected.filter(
      (userId: string): boolean => !this.contains(userId),
    ).length
  }

  /**
   * Clients on their way
   */
  public get joiningCount(): number {
    return this.joining.length
  }

  /**
   * Players the Game Server counts as connected
   */
  public get actors(): number {
    return this.actorCount
  }

  /**
   * Whether lobbies show it
   */
  public get listed(): boolean {
    return this.isVisible && this.reported
  }

  /**
   * Whether it's full by the Master's count
   */
  public get full(): boolean {
    return this.maxPlayers > 0 && this.playerCount >= this.maxPlayers
  }

  /**
   * Whether a closed game like this one is kept without a server
   */
  public get preservable(): boolean {
    return this.isPersistent && this.inactiveCount > 0
  }

  /**
   * Whether a user is in the game, away from it or on the way
   * @param userId who, or null
   */
  public contains(userId: string | null): boolean {
    if (userId === null) return false

    return (
      this.inactive.includes(userId) ||
      this.active.includes(userId) ||
      this.joining.some((peer: JoiningPeer): boolean => peer.userId === userId)
    )
  }

  /**
   * Whether a user has a seat reserved
   * @param userId who, or null
   */
  public expects(userId: string | null): boolean {
    return userId !== null && this.expected.includes(userId)
  }

  /**
   * Whether the Game Server banned a user from it
   * @param userId who, or null
   */
  public bans(userId: string | null): boolean {
    return this.excluded.some(
      (user: ExcludedUser): boolean => user.userId === userId,
    )
  }

  /**
   * Takes max players, open, visible and every property of a request
   * @param table properties the client sent
   */
  public configure(table: PhotonHashtable): void {
    const known = WellKnownProperties.state(table)

    if (known.maxPlayers !== null) this.maxPlayers = known.maxPlayers
    if (known.isOpen !== null) this.isOpen = known.isOpen
    if (known.isVisible !== null) this.isVisible = known.isVisible

    this.clear()
    for (const [key, value] of known.table.entries()) {
      if (value.data !== null) this.properties.set(key, value)
    }

    this.refresh()
  }

  /**
   * Applies a report from the Game Server
   * @param update what changed
   */
  public update(update: GameUpdate): boolean {
    const before = this.playerCount
    let changed = !this.reported

    this.expectsReplication = false
    this.reported = true
    if (update.checkUserIdOnJoin !== null) {
      this.checkUserIdOnJoin = update.checkUserIdOnJoin
    }

    const inactive = update.inactiveCount & 0xff
    const actors = update.actorCount & 0xff
    changed ||= inactive !== this.inactiveCount || actors !== this.actorCount
    this.inactiveCount = inactive
    this.actorCount = actors

    this.moved(update)
    changed = this.shutOut(update.excludedUsers) || changed
    changed = this.reserved(update.expectedUsers) || changed
    changed = this.described(update) || changed
    this.refresh()

    if (
      update.isPersistent !== null &&
      update.isPersistent !== this.isPersistent
    ) {
      this.isPersistent = update.isPersistent
      changed = true
    }

    this.recount(before)
    return changed
  }

  /**
   * Holds a seat for a client the Master sends over
   * @param userId who, or null
   */
  public seat(userId: string | null): void {
    this.expectsReplication = false
    if (this.contains(userId)) return

    const before = this.playerCount
    this.joining.push({
      /**
       * Who the seat is kept for
       */
      userId: userId ?? '',
      /**
       * Clock reading the join timeout counts from
       */
      since: this.host.clock(),
    })
    this.recount(before)
    this.refresh()

    if (userId !== null) this.host.players.joined(userId, this)
  }

  /**
   * Whether a requester and the users they bring all fit
   * @param userId who's asking, or null
   * @param users user ids they want seats for, or null
   */
  public fits(userId: string | null, users: readonly string[] | null): boolean {
    if (users === null || this.maxPlayers === 0) return true

    const extra = users.filter(
      (user: string): boolean =>
        !this.contains(user) && !this.expects(user) && user !== userId,
    ).length
    const own = this.contains(userId) || this.expects(userId) ? 0 : 1

    return this.maxPlayers >= this.playerCount + extra + own
  }

  /**
   * Reserves seats for users a requester brings
   * @param users user ids to keep seats for, or null
   */
  public reserve(users: readonly string[] | null): void {
    for (const user of users ?? []) {
      if (this.expects(user)) continue

      const before = this.playerCount
      this.expected.push(user)
      this.recount(before)
    }
  }

  /**
   * Gives up seats of clients that never arrived
   * @param before clock reading seats have to be newer than
   */
  public expire(before: number): void {
    if (this.joining.length === 0) return

    const count = this.playerCount
    const late = this.joining.filter(
      (peer: JoiningPeer): boolean => peer.since < before,
    )

    this.joining = this.joining.filter(
      (peer: JoiningPeer): boolean => peer.since >= before,
    )
    for (const peer of late) {
      if (peer.userId !== '') this.host.players.left(peer.userId)
    }

    this.recount(count)
    this.refresh()
  }

  /**
   * The game as a lobby list shows it
   */
  public entry(): PhotonHashtable {
    const entry = PhotonHashtable.of()
    for (const [key, value] of this.properties.entries()) {
      entry.set(key, value)
    }

    entry
      .set(
        PhotonValue.byte(GameProperty.PLAYER_COUNT),
        PhotonValue.byte(this.playerCount & 0xff),
      )
      .set(
        PhotonValue.byte(GameProperty.MAX_PLAYERS),
        PhotonValue.byte(this.maxPlayers),
      )
      .set(
        PhotonValue.byte(GameProperty.IS_OPEN),
        PhotonValue.bool(this.isOpen),
      )
      .delete(PhotonValue.byte(GameProperty.IS_VISIBLE))

    return entry
  }

  /**
   * Whether the game has every property of a filter, same type and value
   * @param filter properties a client asked for, or null
   */
  public matches(filter: PhotonHashtable | null): boolean {
    if (filter === null) return true

    for (const [key, wanted] of filter.entries()) {
      const mine = this.properties.get(key)?.identity ?? null
      if (mine === null || mine !== wanted.identity) return false
    }

    return true
  }

  /**
   * Whether clients on a transport can reach the game
   * @param transport transport id of the client
   */
  public supports(transport: number): boolean {
    return this.server?.supports(transport) ?? false
  }

  /**
   * The Game Server address a client is sent to
   * @param peer who's asking
   */
  public address(peer: MasterPeer): string {
    const transport = GameState.TRANSPORTS.get(peer.transport) ?? 'Unknown'

    this.server ??= this.host.balancer.pick(peer.transport)
    if (this.server === null) {
      throw new Error(ErrorMessage.FAILED_TO_GET_SERVER_INSTANCE)
    }

    if (!this.server.supports(peer.transport)) {
      throw new Error(
        `Failed to get GS for game. It is on GS which does not support protcol ${transport} `,
      )
    }

    const address = this.server.address(
      peer.transport,
      peer.ipv6,
      peer.hostnames,
    )
    if (address === null || address === '') {
      const family = peer.ipv6 ? 'InterNetworkV6' : 'InterNetwork'

      throw new Error(
        `No GS address configured for Protocol ${transport} (Peer Type: ${transport}, AddressFamily: ${family})`,
      )
    }

    return address
  }

  /**
   * Forgets every user once the game is gone
   */
  public removed(): void {
    const users = [
      ...this.active,
      ...this.inactive,
      ...this.joining.map<string>((peer: JoiningPeer): string => peer.userId),
    ]

    for (const userId of users) {
      this.gone(userId, false)
    }
  }

  /**
   * Works out again whether random matching may pick it
   */
  private refresh(): void {
    const joinable = this.computeJoinable()
    if (joinable === this.joinable) return

    this.joinable = joinable
    this.lobby.list.joinable(this)
  }

  /**
   * Whether random matching may pick it right now
   */
  private computeJoinable(): boolean {
    return (
      this.isOpen &&
      this.isVisible &&
      (this.reported || this.isPersistent) &&
      !this.full
    )
  }

  /**
   * Tells the lobby about a changed player count
   * @param before the count before the change
   */
  private recount(before: number): void {
    if (before !== this.playerCount) this.lobby.list.counted(this, before)
  }

  /**
   * Empties the property table
   */
  private clear(): void {
    for (const [key] of [...this.properties.entries()]) {
      this.properties.delete(key)
    }
  }

  /**
   * Moves users between the lists the way a report says
   * @param update what changed
   */
  private moved(update: GameUpdate): void {
    for (const userId of update.inactiveUsers) {
      this.gone(userId, true)
    }

    for (const userId of update.newUsers) {
      this.arrived(userId)
    }

    for (const userId of update.removedUsers) {
      this.gone(userId, false)
    }

    for (const userId of update.failedToAdd) {
      this.unseat(userId)
      if (userId !== '') this.host.players.left(userId)
    }
  }

  /**
   * Notes a user who reached the game
   * @param userId who
   */
  private arrived(userId: string): void {
    this.unseat(userId)
    if (userId === '') return

    GameState.drop(this.inactive, userId)
    this.active.push(userId)
    this.host.players.joined(userId, this)
  }

  /**
   * Notes a user who left the game or went inactive
   * @param userId who
   * @param deactivated whether a seat is kept for them
   */
  private gone(userId: string, deactivated: boolean): void {
    this.unseat(userId)
    if (userId === '') return

    GameState.drop(this.active, userId)
    if (!deactivated) GameState.drop(this.inactive, userId)
    else if (!this.inactive.includes(userId)) this.inactive.push(userId)

    this.host.players.left(userId)
  }

  /**
   * Takes one entry of a user off a list
   * @param list where to look
   * @param userId who
   */
  private static drop(list: string[], userId: string): void {
    const index = list.indexOf(userId)
    if (index >= 0) list.splice(index, 1)
  }

  /**
   * Takes one seat of a user off the joining list
   * @param userId who, empty for nobody in particular
   */
  private unseat(userId: string): void {
    const index = this.joining.findIndex(
      (peer: JoiningPeer): boolean => peer.userId === userId,
    )
    if (index >= 0) this.joining.splice(index, 1)
  }

  /**
   * Adds banned users, and tells whether any were reported
   * @param users who the Game Server shut out
   */
  private shutOut(users: readonly ExcludedUser[]): boolean {
    for (const user of users) {
      if (
        user.reason !== GameState.BANNED &&
        user.reason !== GameState.GLOBAL_BANNED
      ) {
        continue
      }

      this.excluded.push(user)
      if (user.reason === GameState.GLOBAL_BANNED) this.host.ban(user.userId)
    }

    return users.length > 0
  }

  /**
   * Replaces the reserved users, and tells whether they differ
   * @param users who has a seat reserved, or null
   */
  private reserved(users: readonly string[] | null): boolean {
    if (users === null) return false

    const same =
      users.length === this.expected.length &&
      users.every(
        (userId: string, index: number): boolean =>
          userId === this.expected[index],
      )
    if (same) return false

    this.expected = [...users]
    return true
  }

  /**
   * Applies max players, open, visible and properties of a report
   * @param update what changed
   */
  private described(update: GameUpdate): boolean {
    let changed = false

    if (
      update.maxPlayers !== null &&
      (update.maxPlayers & 0xff) !== this.maxPlayers
    ) {
      this.maxPlayers = update.maxPlayers & 0xff
      this.properties.set(
        PhotonValue.byte(GameProperty.MAX_PLAYERS),
        PhotonValue.byte(this.maxPlayers),
      )
      changed = true
    }

    if (update.isOpen !== null && update.isOpen !== this.isOpen) {
      this.isOpen = update.isOpen
      this.properties.set(
        PhotonValue.byte(GameProperty.IS_OPEN),
        PhotonValue.bool(update.isOpen),
      )
      changed = true
    }

    if (update.isVisible !== null && update.isVisible !== this.isVisible) {
      this.isVisible = update.isVisible
      changed = true
    }

    if (update.propertyFilter !== null) {
      changed = this.filtered(update.propertyFilter) || changed
    }

    if (update.properties !== null) {
      changed = this.merged(update.properties) || changed
    }

    return changed
  }

  /**
   * Drops properties lobbies aren't shown, and tells whether any went
   * @param bytes keys shown in lobbies as a GpBinary 1.8 array
   */
  private filtered(bytes: Uint8Array): boolean {
    const shown = new Set<string | null>(
      (GameState.decode(bytes).items() ?? []).map<string | null>(
        (item: PhotonData): string | null => GameState.identity(item),
      ),
    )

    let changed = false
    for (const [key] of [...this.properties.entries()]) {
      if (key.identity !== null && shown.has(key.identity)) continue

      this.properties.delete(key)
      changed = true
    }

    this.properties.set(
      PhotonValue.byte(GameProperty.MAX_PLAYERS),
      PhotonValue.byte(this.maxPlayers),
    )

    return changed
  }

  /**
   * Merges changed properties, and tells whether any differ
   * @param bytes changed properties as a GpBinary 1.8 hashtable
   */
  private merged(bytes: Uint8Array): boolean {
    let changed = false

    for (const [key, value] of GameState.decode(bytes).table()?.entries() ??
      []) {
      const old = this.properties.get(key)
      if (value.data === null) {
        changed = this.properties.delete(key) || changed
        continue
      }

      if (old !== null && PropertyEquality.same(old, value)) continue

      this.properties.set(key, value)
      changed = true
    }

    return changed
  }
}
