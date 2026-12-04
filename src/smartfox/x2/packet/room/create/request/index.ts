import type { RoomSettings } from '../../../../entity/settings/index.ts'

/**
 * Asks for a new room
 * @class
 */
export class CreateRoomRequest {
  /**
   * What the room should be like
   */
  public readonly settings: RoomSettings

  /**
   * Whether the creator joins it straight away
   */
  public readonly autoJoin: boolean

  /**
   * Id of the room to leave after joining, or null
   */
  public readonly roomToLeave: number | null

  /**
   * @param settings what the room should be like
   * @param autoJoin whether the creator joins it straight away
   * @param roomToLeave id of the room to leave after joining, or null
   */
  private constructor(
    settings: RoomSettings,
    autoJoin: boolean,
    roomToLeave: number | null,
  ) {
    this.settings = settings
    this.autoJoin = autoJoin
    this.roomToLeave = roomToLeave
  }

  /**
   * A request for a new room
   * @param settings what the room should be like
   * @param autoJoin whether the creator joins it straight away
   * @param roomToLeave id of the room to leave after joining, or null
   */
  public static of(
    settings: RoomSettings,
    autoJoin = false,
    roomToLeave: number | null = null,
  ): CreateRoomRequest {
    return new CreateRoomRequest(settings, autoJoin, roomToLeave)
  }
}
