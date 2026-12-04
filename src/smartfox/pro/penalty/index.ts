/**
 * What happens to a user who broke a rule
 */
export type PenaltyAction = 'warn' | 'kick' | 'ban'

/**
 * One step up the ladder for a user who broke a rule
 * @class
 */
export class Penalty {
  /**
   * What happens to them
   */
  public readonly action: PenaltyAction

  /**
   * What they're told
   */
  public readonly text: string

  /**
   * How long a ban lasts in ms, null for good
   */
  public readonly duration: number | null

  /**
   * @param action what happens to them
   * @param text what they're told
   * @param duration how long a ban lasts in ms, null for good
   */
  private constructor(
    action: PenaltyAction,
    text: string,
    duration: number | null,
  ) {
    this.action = action
    this.text = text
    this.duration = duration
  }

  /**
   * A telling off
   * @param text what they're told
   */
  public static warn(text: string): Penalty {
    return new Penalty('warn', text, null)
  }

  /**
   * A hang up
   * @param text what they're told
   */
  public static kick(text: string): Penalty {
    return new Penalty('kick', text, null)
  }

  /**
   * A hang up they can't come back from
   * @param text what they're told
   * @param duration how long it lasts in ms, null for good
   */
  public static ban(text: string, duration: number | null): Penalty {
    return new Penalty('ban', text, duration)
  }
}
