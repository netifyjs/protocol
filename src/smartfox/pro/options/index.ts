import type { Logger } from '@netifyjs/netify'

import type { BanStore } from '../bans/store/index.ts'
import type { BuddyStore } from '../buddies/store/index.ts'
import type { CounterStore } from '../counters/store/index.ts'
import type { FilterOptions } from '../filter/index.ts'
import type { FloodOptions } from '../flood/index.ts'
import type { Authenticator } from '../login/authenticator/index.ts'
import type { ZoneMessages } from '../messages/index.ts'

/**
 * A room that's open from the start
 */
export type RoomPlan = {
  /**
   * What clients see in the room list
   */
  readonly name: string

  /**
   * Most players it holds
   */
  readonly maxUsers: number

  /**
   * Most spectators it holds
   */
  readonly maxSpectators?: number

  /**
   * Whether it's a game room
   */
  readonly game?: boolean

  /**
   * What joiners have to type
   */
  readonly password?: string

  /**
   * Whether it's a limbo room
   */
  readonly limbo?: boolean
}

/**
 * Caps on what one user can do
 */
export type ZoneLimits = {
  /**
   * Longest chat line in characters, 4096 by default
   */
  readonly messageLength?: number

  /**
   * Longest user or room name in characters
   */
  readonly nameLength?: number

  /**
   * Most rooms one user can have open
   */
  readonly roomsPerUser?: number

  /**
   * Most variables on one room
   */
  readonly roomVariables?: number

  /**
   * Most variables on one user
   */
  readonly userVariables?: number
}

/**
 * How buddy lists behave
 */
export type BuddyPlan = {
  /**
   * Where lists are kept, memory by default
   */
  readonly store?: BuddyStore

  /**
   * Most buddies on one list, 200 by default
   */
  readonly limit?: number

  /**
   * Whether the other side has to agree to an add
   */
  readonly permission?: boolean
}

/**
 * How one zone is set up
 */
export type ZoneOptions = {
  /**
   * Most users online at once
   */
  readonly maxUsers?: number

  /**
   * Most rooms open at once
   */
  readonly maxRooms?: number

  /**
   * Rooms that are open from the start
   */
  readonly rooms?: readonly RoomPlan[]

  /**
   * Whether a login with no name gets a guest name, on by default
   */
  readonly guests?: boolean

  /**
   * What guest names start with
   */
  readonly guestPrefix?: string

  /**
   * Whether everyone hears about room head counts, on by default
   */
  readonly counts?: boolean

  /**
   * Decides who gets in, anyone by default
   */
  readonly authenticator?: Authenticator

  /**
   * Unwanted words and what to do about them
   */
  readonly filter?: FilterOptions

  /**
   * How much chat one user may send
   */
  readonly flood?: FloodOptions

  /**
   * Where bans are kept, memory by default
   */
  readonly bans?: BanStore

  /**
   * Whether flooding and swearing ban the address or only the name, the address by default
   */
  readonly banMode?: 'address' | 'name'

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
   * How buddy lists behave
   */
  readonly buddies?: BuddyPlan

  /**
   * Caps on what one user can do
   */
  readonly limits?: ZoneLimits

  /**
   * Replacements for the texts clients are sent
   */
  readonly messages?: Partial<ZoneMessages>

  /**
   * How long a kicked user gets to read why, 1000 ms by default
   */
  readonly kickDelay?: number
}
