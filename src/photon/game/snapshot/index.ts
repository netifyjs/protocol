import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'
import type { ExcludedUser } from '../../registry/index.ts'
import type { CacheSlice } from '../cache/index.ts'

/**
 * One seat of a room as it's saved
 */
export type ActorSnapshot = {
  /**
   * Its number in the room
   */
  readonly number: number

  /**
   * User id of whoever sits there
   */
  readonly userId: string

  /**
   * Whether a connection is playing it
   */
  readonly active: boolean

  /**
   * Its own properties
   */
  readonly properties: PhotonHashtable

  /**
   * Clock time it went away in ms, or null
   */
  readonly deactivatedAt: number | null
}

/**
 * Everything a room needs to come back later
 */
export type RoomSnapshot = {
  /**
   * Highest actor number given out
   */
  readonly counter: number

  /**
   * Every seat, or null
   */
  readonly actors: readonly ActorSnapshot[] | null

  /**
   * Properties without the well-known ones, or null
   */
  readonly properties: PhotonHashtable | null

  /**
   * Cache slices that hold events, or null
   */
  readonly slices: readonly CacheSlice[] | null

  /**
   * Actor numbers by interest group, or null
   */
  readonly groups: ReadonlyMap<number, readonly number[]> | null

  /**
   * How long the empty room stays in ms
   */
  readonly emptyRoomTtl: number

  /**
   * Whether players may join
   */
  readonly isOpen: boolean

  /**
   * Whether lobbies list it
   */
  readonly isVisible: boolean

  /**
   * Name of its lobby, or null
   */
  readonly lobbyId: string | null

  /**
   * Type of its lobby
   */
  readonly lobbyType: number

  /**
   * Property keys lobbies show, or null
   */
  readonly lobbyProperties: readonly PhotonValue[] | null

  /**
   * Most players allowed, 0 for any number
   */
  readonly maxPlayers: number

  /**
   * How long a player's seat is kept in ms
   */
  readonly playerTtl: number

  /**
   * Index new cached events go to
   */
  readonly slice: number

  /**
   * Room option bits
   */
  readonly flags: number

  /**
   * Users kept out
   */
  readonly excluded: readonly ExcludedUser[]

  /**
   * User ids with a seat kept
   */
  readonly expected: readonly string[]
}
