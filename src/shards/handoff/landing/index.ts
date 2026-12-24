import type { Move } from '../../../control/index.ts'

/**
 * How a player's arrival on a shard turned out
 * @class
 */
export class Landing {
  /**
   * Whether the player's state came across
   */
  public readonly arrived: boolean

  /**
   * The player's state, or null
   */
  public readonly state: unknown

  /**
   * Where to send the player back to, or null
   */
  public readonly move: Move | null

  /**
   * What made the claim fail, or null
   */
  public readonly cause: unknown

  /**
   * @param arrived whether the state came across
   * @param state the player's state, or null
   * @param move where to send them back to, or null
   * @param cause what made the claim fail, or null
   */
  private constructor(
    arrived: boolean,
    state: unknown,
    move: Move | null,
    cause: unknown,
  ) {
    this.arrived = arrived
    this.state = state
    this.move = move
    this.cause = cause
  }

  /**
   * The player made it with their state
   * @param state what the old shard handed off
   */
  public static arrived(state: unknown): Landing {
    return new Landing(true, state, null, null)
  }

  /**
   * The player goes back to their old shard to be recalled
   * @param move back to the old shard
   * @param cause what made the claim fail, or null
   */
  public static bounced(move: Move, cause: unknown): Landing {
    return new Landing(false, null, move, cause)
  }

  /**
   * Nobody holds the player's state any more
   */
  public static lost(): Landing {
    return new Landing(false, null, null, null)
  }
}
