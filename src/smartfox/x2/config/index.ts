import type { Logger } from '@netifyjs/netify'

import type { CounterStore } from '../../pro/counters/store/index.ts'
import type { BanStore } from '../ban/store/index.ts'
import type { PrivilegeId } from '../entity/privilege/index.ts'
import type {
  MMOSettings,
  RoomEvents,
  RoomPermissions,
} from '../entity/settings/index.ts'
import type { VariableValue } from '../entity/variable/type/index.ts'
import type { FloodFilterConfig } from '../flood/index.ts'
import type { LoginAttempt } from '../login/attempt/index.ts'
import type { LoginVerdict } from '../login/verdict/index.ts'
import type { RosterStore } from '../roster/store/index.ts'
import type { WordsFilterConfig } from '../words/index.ts'

/**
 * When a room made at runtime is taken away
 */
export const AutoRemove = {
  /**
   * Games go once empty, other rooms once empty with their creator gone
   */
  DEFAULT: 'default',
  /**
   * As soon as nobody is inside
   */
  WHEN_EMPTY: 'empty',
  /**
   * Once nobody is inside and the creator has left the server
   */
  WHEN_EMPTY_AND_CREATOR_IS_GONE: 'orphaned',
  /**
   * Never
   */
  NEVER_REMOVE: 'never',
} as const

/**
 * One of the room removal rules
 */
export type AutoRemoveMode = (typeof AutoRemove)[keyof typeof AutoRemove]

/**
 * A room variable a room starts with
 */
export type RoomVariableConfig = {
  /**
   * Its name
   */
  readonly name: string

  /**
   * Its value
   */
  readonly value: VariableValue

  /**
   * Whether clients are barred from changing it, false by default
   */
  readonly private?: boolean

  /**
   * Whether it's shown in room lists too, false by default
   */
  readonly global?: boolean

  /**
   * Whether clients never see it, false by default
   */
  readonly hidden?: boolean
}

/**
 * A room that exists from the start
 */
export type RoomConfig = {
  /**
   * Room name
   */
  readonly name: string

  /**
   * Group it belongs to, default by default
   */
  readonly groupId?: string

  /**
   * Password, none by default
   */
  readonly password?: string

  /**
   * Most players it holds, 20 by default
   */
  readonly maxUsers?: number

  /**
   * Most spectators it holds, 0 by default
   */
  readonly maxSpectators?: number

  /**
   * Most room variables it holds, the zone's limit by default
   */
  readonly maxVariables?: number

  /**
   * Whether it's a game room, false by default
   */
  readonly game?: boolean

  /**
   * Whether it's left out of room lists, false by default
   */
  readonly hidden?: boolean

  /**
   * Variables it starts with
   */
  readonly variables?: readonly RoomVariableConfig[]

  /**
   * What users may change about it
   */
  readonly permissions?: Partial<RoomPermissions>

  /**
   * Which events clients are told about
   */
  readonly events?: Partial<RoomEvents>

  /**
   * What makes it an MMO room
   */
  readonly mmo?: Partial<MMOSettings> & Pick<MMOSettings, 'defaultAOI'>
}

/**
 * What one kind of user may do
 */
export type PrivilegeProfile = {
  /**
   * Names of the requests this kind of user can't make
   */
  readonly denied: readonly string[]

  /**
   * Whether they can kick, ban and change rooms they don't own
   */
  readonly superUser: boolean
}

/**
 * How buddy lists work in a zone
 */
export type BuddyListConfig = {
  /**
   * Most buddies on one list, 100 by default
   */
  readonly maxBuddies?: number

  /**
   * Most buddy variables per user, 15 by default
   */
  readonly maxVariables?: number

  /**
   * Whether someone who's added sees the adder as a buddy for the session, true by default
   */
  readonly temporaryBuddies?: boolean

  /**
   * Whether variables starting with a dollar sign outlive a session, true by default
   */
  readonly offlineVariables?: boolean

  /**
   * Custom states users can pick from
   */
  readonly states?: readonly string[]

  /**
   * Whether buddy messages go through the words filter, false by default
   */
  readonly filterMessages?: boolean

  /**
   * Where lists are kept between sessions, memory by default
   */
  readonly store?: RosterStore
}

/**
 * A game node a cluster lobby can send a user to
 */
export type GameNode = {
  /**
   * Host name or address of the node
   */
  readonly host: string

  /**
   * Port the node listens on
   */
  readonly port: number

  /**
   * Zone to log into there
   */
  readonly zone: string

  /**
   * One-time password for the user
   */
  readonly token: string
}

/**
 * Picks the game node for a cluster request
 */
export type ClusterBalancer = (
  userName: string,
  request: object,
) => GameNode | null | Promise<GameNode | null>

/**
 * Checks a login for a zone
 */
export type Authenticator = (
  attempt: LoginAttempt,
) => LoginVerdict | Promise<LoginVerdict>

/**
 * How one zone is set up
 */
export type ZoneConfig = {
  /**
   * Most users online at once, 1000 by default
   */
  readonly maxUsers?: number

  /**
   * Most rooms at once, 500 by default
   */
  readonly maxRooms?: number

  /**
   * Whether a login with no name gets a guest name, true by default
   */
  readonly guests?: boolean

  /**
   * What guest names start with
   */
  readonly guestPrefix?: string

  /**
   * Whether a second login under a name throws out the first, true by default
   */
  readonly forceLogout?: boolean

  /**
   * Checks every login, anyone gets in by default
   */
  readonly authenticator?: Authenticator

  /**
   * Seconds a dropped user may take to reconnect, 0 by default
   */
  readonly reconnectionSeconds?: number

  /**
   * Seconds a user may stay silent, 300 by default
   */
  readonly maxUserIdle?: number

  /**
   * Shortest time between head count updates for one room in ms, 1000 by default
   */
  readonly userCountInterval?: number

  /**
   * Shortest room name, 3 by default
   */
  readonly minRoomNameLength?: number

  /**
   * Longest room name, 10 by default
   */
  readonly maxRoomNameLength?: number

  /**
   * Rooms one user may make per session, 5 by default
   */
  readonly maxRoomsPerUser?: number

  /**
   * Variables one user may hold, 5 by default
   */
  readonly maxUserVariables?: number

  /**
   * Variables one room may hold, 5 by default
   */
  readonly maxRoomVariables?: number

  /**
   * Rooms one user may be in at once, 10 by default
   */
  readonly maxJoinedRooms?: number

  /**
   * Every group clients may subscribe to
   */
  readonly groups?: readonly string[]

  /**
   * Groups a user is subscribed to at login
   */
  readonly defaultGroups?: readonly string[]

  /**
   * Rooms that exist from the start
   */
  readonly rooms?: readonly RoomConfig[]

  /**
   * What each kind of user may do, by privilege id
   */
  readonly privileges?: Readonly<Record<number, PrivilegeProfile>>

  /**
   * Privilege a named user gets, standard by default
   */
  readonly defaultPrivilege?: PrivilegeId

  /**
   * Words nobody gets to say, off by default
   */
  readonly words?: WordsFilterConfig

  /**
   * Request rate limits, off by default
   */
  readonly flood?: FloodFilterConfig

  /**
   * Buddy lists, off by default
   */
  readonly buddies?: BuddyListConfig

  /**
   * Where bans are kept, memory by default
   */
  readonly bans?: BanStore

  /**
   * Whether logins get in or are refused while the ban store is down, in by default
   */
  readonly banOutage?: 'admit' | 'refuse'

  /**
   * Where warnings and kicks are counted, each session's memory by default
   */
  readonly counters?: CounterStore

  /**
   * Hears about stores that fail, the console by default
   */
  readonly logger?: Logger

  /**
   * Sends users to game nodes, for a cluster lobby
   */
  readonly cluster?: ClusterBalancer
}

/**
 * Every zone of a server, by the name clients log into
 */
export type ZonesConfig = Readonly<Record<string, ZoneConfig>>
