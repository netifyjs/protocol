import type { SfsObject } from '../../data/object/index.ts'
import type { User } from '../user/index.ts'

/**
 * How an invited user answered
 */
export const InvitationReply = {
  /**
   * They said yes
   */
  ACCEPT: 0,
  /**
   * They said no
   */
  REFUSE: 1,
  /**
   * They didn't answer in time
   */
  EXPIRED: 255,
} as const

/**
 * An offer one user makes to another, such as joining a game
 * @class
 */
export class Invitation {
  /**
   * Its id
   */
  public readonly id: number

  /**
   * Who sent it
   */
  public readonly inviter: User

  /**
   * Who it's for
   */
  public readonly invitee: User

  /**
   * How long the invitee has to answer
   */
  public readonly secondsForAnswer: number

  /**
   * Whatever the inviter attached, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param id its id
   * @param inviter who sent it
   * @param invitee who it's for
   * @param secondsForAnswer how long the invitee has to answer
   * @param params whatever the inviter attached, or null
   */
  private constructor(
    id: number,
    inviter: User,
    invitee: User,
    secondsForAnswer: number,
    params: SfsObject | null,
  ) {
    this.id = id
    this.inviter = inviter
    this.invitee = invitee
    this.secondsForAnswer = secondsForAnswer
    this.params = params
  }

  /**
   * An invitation
   * @param id its id
   * @param inviter who sent it
   * @param invitee who it's for
   * @param secondsForAnswer how long the invitee has to answer
   * @param params whatever the inviter attached, or null
   */
  public static of(
    id: number,
    inviter: User,
    invitee: User,
    secondsForAnswer: number,
    params: SfsObject | null = null,
  ): Invitation {
    return new Invitation(id, inviter, invitee, secondsForAnswer, params)
  }
}
