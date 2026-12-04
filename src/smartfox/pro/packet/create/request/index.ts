import type { RoomVariable } from '../../../variable/index.ts'

/**
 * The script a new room runs
 */
export type RoomExtension = {
  /**
   * Name the extension goes by
   */
  readonly name: string

  /**
   * Script file it loads
   */
  readonly script: string
}

/**
 * What a client asks for in a new room
 */
export type RoomSettings = {
  /**
   * Name of the room
   */
  readonly name: string

  /**
   * Password to get in, empty for none
   */
  readonly password: string

  /**
   * Most players it holds
   */
  readonly maxUsers: number

  /**
   * Most spectators it holds
   */
  readonly maxSpectators: number

  /**
   * Whether it's a game room
   */
  readonly game: boolean

  /**
   * Whether the creator leaves their current room
   */
  readonly exit: boolean

  /**
   * Whether the creator joins as a spectator
   */
  readonly spectator: boolean

  /**
   * Whether the room sends user counts, or null for the zone's default
   */
  readonly count: boolean | null

  /**
   * Script the room runs, or null
   */
  readonly extension: RoomExtension | null

  /**
   * Variables the room starts with
   */
  readonly variables: readonly RoomVariable[]
}

/**
 * A client asking for a new room
 * @class
 */
export class CreateRoomRequest {
  /**
   * Room the client is in
   */
  public readonly from: number

  /**
   * What the room should be like
   */
  public readonly settings: RoomSettings

  /**
   * @param from room the client is in
   * @param settings what the room should be like
   */
  private constructor(from: number, settings: RoomSettings) {
    this.from = from
    this.settings = settings
  }

  /**
   * A room creation request
   * @param from room the client is in
   * @param settings what the room should be like
   */
  public static of(from: number, settings: RoomSettings): CreateRoomRequest {
    return new CreateRoomRequest(from, settings)
  }
}
