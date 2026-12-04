import type { SfsObject } from '../../../../data/object/index.ts'
import type { User } from '../../../../entity/user/index.ts'

/**
 * An invitation as the invited user gets it
 * @class
 */
export class InvitationEvent {
  /**
   * Id replies have to quote
   */
  public readonly id: number

  /**
   * Id of whoever sent it
   */
  public readonly inviterId: number

  /**
   * Full data of whoever sent it, or null
   */
  public readonly inviter: User | null

  /**
   * Seconds the invited user has to reply
   */
  public readonly secondsForAnswer: number

  /**
   * Whatever the inviter attached, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param id id replies have to quote
   * @param inviterId id of whoever sent it
   * @param inviter full data of whoever sent it, or null
   * @param secondsForAnswer seconds the invited user has to reply
   * @param params whatever the inviter attached, or null
   */
  private constructor(
    id: number,
    inviterId: number,
    inviter: User | null,
    secondsForAnswer: number,
    params: SfsObject | null,
  ) {
    this.id = id
    this.inviterId = inviterId
    this.inviter = inviter
    this.secondsForAnswer = secondsForAnswer
    this.params = params
  }

  /**
   * An invitation from someone the client may not know
   * @param id id replies have to quote
   * @param inviter full data of whoever sent it
   * @param secondsForAnswer seconds the invited user has to reply
   * @param params whatever the inviter attached, or null
   */
  public static of(
    id: number,
    inviter: User,
    secondsForAnswer: number,
    params: SfsObject | null = null,
  ): InvitationEvent {
    return new InvitationEvent(
      id,
      inviter.id,
      inviter,
      secondsForAnswer,
      params,
    )
  }

  /**
   * An invitation from someone the client already sees
   * @param id id replies have to quote
   * @param inviterId id of whoever sent it
   * @param secondsForAnswer seconds the invited user has to reply
   * @param params whatever the inviter attached, or null
   */
  public static known(
    id: number,
    inviterId: number,
    secondsForAnswer: number,
    params: SfsObject | null = null,
  ): InvitationEvent {
    return new InvitationEvent(id, inviterId, null, secondsForAnswer, params)
  }
}
