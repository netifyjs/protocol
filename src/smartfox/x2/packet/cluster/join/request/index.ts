import type { MatchExpression } from '../../../../entity/match/index.ts'
import type { RoomSettings } from '../../../../entity/settings/index.ts'

/**
 * Joins a matching game on a cluster or makes one
 * @class
 */
export class ClusterJoinOrCreateRequest {
  /**
   * What the game has to match, or null
   */
  public readonly expression: MatchExpression | null

  /**
   * Groups to look in, or null for all
   */
  public readonly groups: readonly string[] | null

  /**
   * Room to create if nothing matches, or null
   */
  public readonly settings: RoomSettings | null

  /**
   * @param expression what the game has to match, or null
   * @param groups groups to look in, or null for all
   * @param settings room to create if nothing matches, or null
   */
  private constructor(
    expression: MatchExpression | null,
    groups: readonly string[] | null,
    settings: RoomSettings | null,
  ) {
    this.expression = expression
    this.groups = groups
    this.settings = settings
  }

  /**
   * A cluster join with a fallback room
   * @param expression what the game has to match, or null
   * @param groups groups to look in, or null for all
   * @param settings room to create if nothing matches, or null
   */
  public static of(
    expression: MatchExpression | null = null,
    groups: readonly string[] | null = null,
    settings: RoomSettings | null = null,
  ): ClusterJoinOrCreateRequest {
    return new ClusterJoinOrCreateRequest(expression, groups, settings)
  }
}
