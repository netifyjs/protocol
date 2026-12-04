import type { MatchExpression } from '../../../../entity/match/index.ts'

/**
 * Searches for rooms
 * @class
 */
export class FindRoomsRequest {
  /**
   * What a room has to match
   */
  public readonly expression: MatchExpression

  /**
   * Group to look in, or null
   */
  public readonly groupId: string | null

  /**
   * Most rooms to return, 0 for all
   */
  public readonly limit: number

  /**
   * @param expression what a room has to match
   * @param groupId group to look in, or null
   * @param limit most rooms to return, 0 for all
   */
  private constructor(
    expression: MatchExpression,
    groupId: string | null,
    limit: number,
  ) {
    this.expression = expression
    this.groupId = groupId
    this.limit = limit
  }

  /**
   * A room search
   * @param expression what a room has to match
   * @param groupId group to look in, or null
   * @param limit most rooms to return, 0 for all
   */
  public static of(
    expression: MatchExpression,
    groupId: string | null = null,
    limit = 0,
  ): FindRoomsRequest {
    return new FindRoomsRequest(expression, groupId, limit)
  }
}
