import type { SfsObject } from '../../../../data/object/index.ts'

/**
 * Invites users to something
 * @class
 */
export class InviteUsersRequest {
  /**
   * Ids of the users and buddies invited
   */
  public readonly invited: readonly number[]

  /**
   * How long they have to answer
   */
  public readonly secondsForAnswer: number

  /**
   * Data that says what the invitation is for, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param invited ids of the users and buddies invited
   * @param secondsForAnswer how long they have to answer
   * @param params data that says what the invitation is for, or null
   */
  private constructor(
    invited: readonly number[],
    secondsForAnswer: number,
    params: SfsObject | null,
  ) {
    this.invited = invited
    this.secondsForAnswer = secondsForAnswer
    this.params = params
  }

  /**
   * An invitation
   * @param invited ids of the users and buddies invited
   * @param secondsForAnswer how long they have to answer
   * @param params data that says what the invitation is for, or null
   */
  public static of(
    invited: readonly number[],
    secondsForAnswer: number,
    params: SfsObject | null = null,
  ): InviteUsersRequest {
    return new InviteUsersRequest(invited, secondsForAnswer, params)
  }
}
