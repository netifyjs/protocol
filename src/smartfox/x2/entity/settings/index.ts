import type { SfsObject } from '../../data/object/index.ts'
import type { MatchExpression } from '../match/index.ts'
import type { RoomVariable } from '../variable/room/index.ts'
import type { Vec3D } from '../vector/index.ts'

/**
 * What users in a room may change about it
 */
export type RoomPermissions = {
  /**
   * Whether the room can be renamed
   */
  readonly allowNameChange: boolean

  /**
   * Whether its password can be set or cleared
   */
  readonly allowPasswordStateChange: boolean

  /**
   * Whether public messages are passed on
   */
  readonly allowPublicMessages: boolean

  /**
   * Whether its capacity can be changed
   */
  readonly allowResizing: boolean
}

/**
 * Which room events clients are told about
 */
export type RoomEvents = {
  /**
   * Whether users hear about others entering
   */
  readonly allowUserEnter: boolean

  /**
   * Whether users hear about others leaving
   */
  readonly allowUserExit: boolean

  /**
   * Whether head counts are sent to the room's group
   */
  readonly allowUserCountChange: boolean

  /**
   * Whether users hear about each other's variables
   */
  readonly allowUserVariablesUpdate: boolean
}

/**
 * The server-side code a room asks for
 */
export type RoomExtension = {
  /**
   * Extension id
   */
  readonly id: string

  /**
   * Main class of the extension
   */
  readonly className: string

  /**
   * Properties file it loads, or empty
   */
  readonly propertiesFile: string
}

/**
 * What makes a room an MMO room
 */
export type MMOSettings = {
  /**
   * How far a user sees in each direction
   */
  readonly defaultAOI: Vec3D

  /**
   * Lowest position allowed, or null
   */
  readonly lowerLimit: Vec3D | null

  /**
   * Highest position allowed, or null
   */
  readonly higherLimit: Vec3D | null

  /**
   * How long a user may stay without a position
   */
  readonly userMaxLimboSeconds: number

  /**
   * How often proximity lists are sent
   */
  readonly proximityListUpdateMillis: number

  /**
   * Whether users learn where others entered their view
   */
  readonly sendAOIEntryPoint: boolean
}

/**
 * What makes a room a managed game
 */
export type GameSettings = {
  /**
   * Whether anyone who matches can join
   */
  readonly isPublic: boolean

  /**
   * Players needed before the game starts
   */
  readonly minPlayersToStartGame: number

  /**
   * Ids of the users invited to a private game
   */
  readonly invitedPlayers: readonly number[]

  /**
   * Group ids searched for more players
   */
  readonly searchableRooms: readonly string[]

  /**
   * Seconds an invitation stays open
   */
  readonly invitationExpiryTime: number

  /**
   * Whether players leave their last room on joining
   */
  readonly leaveLastJoinedRoom: boolean

  /**
   * Whether the room says so once enough players are in
   */
  readonly notifyGameStarted: boolean

  /**
   * Who may play, or null
   */
  readonly playerMatchExpression: MatchExpression | null

  /**
   * Who may watch, or null
   */
  readonly spectatorMatchExpression: MatchExpression | null

  /**
   * Extra data sent with each invitation, or null
   */
  readonly invitationParams: SfsObject | null
}

/**
 * Everything a client says about a room it wants made
 */
export type RoomSettings = {
  /**
   * Room name
   */
  readonly name: string

  /**
   * Password, empty for none
   */
  readonly password: string

  /**
   * Group the room belongs to
   */
  readonly groupId: string

  /**
   * Whether it's a game room
   */
  readonly isGame: boolean

  /**
   * Most players it holds
   */
  readonly maxUsers: number

  /**
   * Most spectators it holds
   */
  readonly maxSpectators: number

  /**
   * Most room variables it holds
   */
  readonly maxVariables: number

  /**
   * Whether only the owner may invite people in
   */
  readonly allowOwnerOnlyInvitation: boolean

  /**
   * Variables it starts with
   */
  readonly variables: readonly RoomVariable[]

  /**
   * What users may change about it, or null
   */
  readonly permissions: RoomPermissions | null

  /**
   * Which events clients are told about, or null
   */
  readonly events: RoomEvents | null

  /**
   * Server-side code it asks for, or null
   */
  readonly extension: RoomExtension | null

  /**
   * What makes it an MMO room, or null
   */
  readonly mmo: MMOSettings | null

  /**
   * What makes it a managed game, or null
   */
  readonly game: GameSettings | null
}
