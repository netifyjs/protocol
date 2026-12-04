import type { MatchExpression } from '../../../../entity/match/index.ts'

/**
 * Joins the first game that fits
 * @class
 */
export class QuickJoinGameRequest {
  /**
   * What the game has to match, or null
   */
  public readonly expression: MatchExpression | null

  /**
   * Groups to look in, or null
   */
  public readonly groups: readonly string[] | null

  /**
   * Ids of the rooms to look at, or null
   */
  public readonly rooms: readonly number[] | null

  /**
   * Id of the room to leave, or null
   */
  public readonly roomToLeave: number | null

  /**
   * @param expression what the game has to match, or null
   * @param groups groups to look in, or null
   * @param rooms ids of the rooms to look at, or null
   * @param roomToLeave id of the room to leave, or null
   */
  private constructor(
    expression: MatchExpression | null,
    groups: readonly string[] | null,
    rooms: readonly number[] | null,
    roomToLeave: number | null,
  ) {
    this.expression = expression
    this.groups = groups
    this.rooms = rooms
    this.roomToLeave = roomToLeave
  }

  /**
   * A quick join over groups or rooms
   * @param expression what the game has to match, or null
   * @param groups groups to look in, or null
   * @param rooms ids of the rooms to look at, or null
   * @param roomToLeave id of the room to leave, or null
   */
  public static of(
    expression: MatchExpression | null,
    groups: readonly string[] | null,
    rooms: readonly number[] | null,
    roomToLeave: number | null = null,
  ): QuickJoinGameRequest {
    return new QuickJoinGameRequest(expression, groups, rooms, roomToLeave)
  }

  /**
   * A quick join that looks through groups
   * @param groups groups to look in
   * @param expression what the game has to match, or null
   * @param roomToLeave id of the room to leave, or null
   */
  public static inGroups(
    groups: readonly string[],
    expression: MatchExpression | null = null,
    roomToLeave: number | null = null,
  ): QuickJoinGameRequest {
    return new QuickJoinGameRequest(expression, groups, null, roomToLeave)
  }

  /**
   * A quick join that looks at given rooms
   * @param rooms ids of the rooms to look at
   * @param expression what the game has to match, or null
   * @param roomToLeave id of the room to leave, or null
   */
  public static inRooms(
    rooms: readonly number[],
    expression: MatchExpression | null = null,
    roomToLeave: number | null = null,
  ): QuickJoinGameRequest {
    return new QuickJoinGameRequest(expression, null, rooms, roomToLeave)
  }
}
