/**
 * How to reach a Game Server on one transport
 */
export type ServerAddress = {
  /**
   * Address for IPv4 clients, or null
   */
  readonly ipv4: string | null

  /**
   * Address for IPv6 clients, or null
   */
  readonly ipv6: string | null

  /**
   * Host name form, or null
   */
  readonly hostname: string | null
}

/**
 * What a Game Server tells the Master about itself
 */
export type GameServerInfo = {
  /**
   * Stays the same across reconnects
   */
  readonly id: string

  /**
   * Addresses by transport id
   */
  readonly addresses: Readonly<Record<number, ServerAddress>>

  /**
   * Transport ids it serves, null for all
   */
  readonly protocols: readonly number[] | null

  /**
   * Lower numbers fill up first
   */
  readonly priority: number

  /**
   * Current load, from 0
   */
  readonly loadLevel: number

  /**
   * How many load levels it counts in
   */
  readonly loadLevels: number

  /**
   * 0 normal, 1 out of rotation, 2 offline
   */
  readonly state: number

  /**
   * Players connected to it, counted from its games if left out
   */
  readonly peerCount?: number

  /**
   * Games it hosts, counted from its reports if left out
   */
  readonly gameCount?: number
}

/**
 * A user a game shut out
 */
export type ExcludedUser = {
  /**
   * Who
   */
  readonly userId: string

  /**
   * Reason code the Game Server gave
   */
  readonly reason: number
}

/**
 * One report about a game, sent by its Game Server
 */
export type GameUpdate = {
  /**
   * Application the game belongs to
   */
  readonly application: string

  /**
   * Version of that application
   */
  readonly version: string

  /**
   * Name of the game
   */
  readonly game: string

  /**
   * Lobby the game is in, null for the default one
   */
  readonly lobby: string | null

  /**
   * Type of that lobby
   */
  readonly lobbyType: number

  /**
   * Whether the Master may create the game from this report
   */
  readonly reinitialize: boolean

  /**
   * Players connected now
   */
  readonly actorCount: number

  /**
   * Players away with a seat kept
   */
  readonly inactiveCount: number

  /**
   * User ids that arrived
   */
  readonly newUsers: readonly string[]

  /**
   * User ids that left for good
   */
  readonly removedUsers: readonly string[]

  /**
   * User ids that went inactive
   */
  readonly inactiveUsers: readonly string[]

  /**
   * User ids that never made it in
   */
  readonly failedToAdd: readonly string[]

  /**
   * Users shut out since the last report
   */
  readonly excludedUsers: readonly ExcludedUser[]

  /**
   * User ids with a seat reserved, null for no change
   */
  readonly expectedUsers: readonly string[] | null

  /**
   * Most players allowed, null for no change
   */
  readonly maxPlayers: number | null

  /**
   * Whether players may join, null for no change
   */
  readonly isOpen: boolean | null

  /**
   * Whether lobbies list it, null for no change
   */
  readonly isVisible: boolean | null

  /**
   * Whether it outlives its players, null for no change
   */
  readonly isPersistent: boolean | null

  /**
   * Whether user ids must be unique in it, null for no change
   */
  readonly checkUserIdOnJoin: boolean | null

  /**
   * Keys shown in lobbies as a GpBinary 1.8 object array, or null
   */
  readonly propertyFilter: Uint8Array | null

  /**
   * Changed properties as a GpBinary 1.8 hashtable, or null
   */
  readonly properties: Uint8Array | null
}

/**
 * The Master as a Game Server sees it
 */
export type MasterFeed = {
  /**
   * Announces a Game Server, again after every reconnect
   * @param server who's reporting
   */
  register(server: GameServerInfo): void

  /**
   * Reports a new load level or state
   * @param server who's reporting
   */
  load(server: GameServerInfo): void

  /**
   * Reports a game that was created or changed
   * @param serverId who's reporting
   * @param update what changed
   */
  update(serverId: string, update: GameUpdate): void

  /**
   * Reports a game that's gone
   * @param serverId who's reporting
   * @param application application the game belonged to
   * @param version version of that application
   * @param game name of the game
   */
  remove(
    serverId: string,
    application: string,
    version: string,
    game: string,
  ): void

  /**
   * Says every game still alive has been reported again
   * @param serverId who's reporting
   */
  replicated(serverId: string): void

  /**
   * Says a Game Server is gone
   * @param serverId who left
   */
  unregister(serverId: string): void
}
