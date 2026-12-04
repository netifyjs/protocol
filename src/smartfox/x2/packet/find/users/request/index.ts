import type { MatchExpression } from '../../../../entity/match/index.ts'

/**
 * Searches for users
 * @class
 */
export class FindUsersRequest {
  /**
   * What a user has to match
   */
  public readonly expression: MatchExpression

  /**
   * Id of the room to look in, or null
   */
  public readonly room: number | null

  /**
   * Group to look in, or null
   */
  public readonly groupId: string | null

  /**
   * Most users to return, 0 for all
   */
  public readonly limit: number

  /**
   * @param expression what a user has to match
   * @param room id of the room to look in, or null
   * @param groupId group to look in, or null
   * @param limit most users to return, 0 for all
   */
  private constructor(
    expression: MatchExpression,
    room: number | null,
    groupId: string | null,
    limit: number,
  ) {
    this.expression = expression
    this.room = room
    this.groupId = groupId
    this.limit = limit
  }

  /**
   * A user search across the zone, a room or a group
   * @param expression what a user has to match
   * @param room id of the room to look in, or null
   * @param groupId group to look in, or null
   * @param limit most users to return, 0 for all
   */
  public static of(
    expression: MatchExpression,
    room: number | null = null,
    groupId: string | null = null,
    limit = 0,
  ): FindUsersRequest {
    return new FindUsersRequest(expression, room, groupId, limit)
  }

  /**
   * A search among the users of one room
   * @param expression what a user has to match
   * @param room id of the room to look in
   * @param limit most users to return, 0 for all
   */
  public static inRoom(
    expression: MatchExpression,
    room: number,
    limit = 0,
  ): FindUsersRequest {
    return new FindUsersRequest(expression, room, null, limit)
  }

  /**
   * A search among the users of one group
   * @param expression what a user has to match
   * @param groupId group to look in
   * @param limit most users to return, 0 for all
   */
  public static inGroup(
    expression: MatchExpression,
    groupId: string,
    limit = 0,
  ): FindUsersRequest {
    return new FindUsersRequest(expression, null, groupId, limit)
  }
}
