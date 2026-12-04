import type { MatchExpression } from '../../../../entity/match/index.ts'
import type { RoomSettings } from '../../../../entity/settings/index.ts'

/**
 * Joins a matching room or makes one
 * @class
 */
export class QuickJoinOrCreateRoomRequest {
  /**
   * What the room has to match
   */
  public readonly expression: MatchExpression

  /**
   * Groups to look in
   */
  public readonly groups: readonly string[]

  /**
   * Room to create if nothing matches
   */
  public readonly settings: RoomSettings

  /**
   * Id of the room to leave, or null
   */
  public readonly roomToLeave: number | null

  /**
   * @param expression what the room has to match
   * @param groups groups to look in
   * @param settings room to create if nothing matches
   * @param roomToLeave id of the room to leave, or null
   */
  private constructor(
    expression: MatchExpression,
    groups: readonly string[],
    settings: RoomSettings,
    roomToLeave: number | null,
  ) {
    this.expression = expression
    this.groups = groups
    this.settings = settings
    this.roomToLeave = roomToLeave
  }

  /**
   * A quick join with a fallback room
   * @param expression what the room has to match
   * @param groups groups to look in
   * @param settings room to create if nothing matches
   * @param roomToLeave id of the room to leave, or null
   */
  public static of(
    expression: MatchExpression,
    groups: readonly string[],
    settings: RoomSettings,
    roomToLeave: number | null = null,
  ): QuickJoinOrCreateRoomRequest {
    return new QuickJoinOrCreateRoomRequest(
      expression,
      groups,
      settings,
      roomToLeave,
    )
  }
}
