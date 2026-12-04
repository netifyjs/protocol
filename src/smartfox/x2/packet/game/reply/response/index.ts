import type { SfsObject } from '../../../../data/object/index.ts'
import type { User } from '../../../../entity/user/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * An invited user's answer for the inviter, or why a reply was refused
 * @class
 */
export class InvitationReplyResponse {
  /**
   * Id of whoever answered
   */
  public readonly inviteeId: number

  /**
   * Full data of whoever answered, or null
   */
  public readonly invitee: User | null

  /**
   * One of the invitation reply ids
   */
  public readonly reply: number

  /**
   * Whatever came with the answer, or null
   */
  public readonly params: SfsObject | null

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param inviteeId id of whoever answered
   * @param invitee full data of whoever answered, or null
   * @param reply one of the invitation reply ids
   * @param params whatever came with the answer, or null
   * @param error why it failed, or null
   */
  private constructor(
    inviteeId: number,
    invitee: User | null,
    reply: number,
    params: SfsObject | null,
    error: SfsError | null,
  ) {
    this.inviteeId = inviteeId
    this.invitee = invitee
    this.reply = reply
    this.params = params
    this.error = error
  }

  /**
   * An answer from someone the inviter may not know
   * @param invitee full data of whoever answered
   * @param reply one of the invitation reply ids
   * @param params whatever came with the answer, or null
   */
  public static success(
    invitee: User,
    reply: number,
    params: SfsObject | null = null,
  ): InvitationReplyResponse {
    return new InvitationReplyResponse(invitee.id, invitee, reply, params, null)
  }

  /**
   * An answer from someone the inviter already sees
   * @param inviteeId id of whoever answered
   * @param reply one of the invitation reply ids
   * @param params whatever came with the answer, or null
   */
  public static known(
    inviteeId: number,
    reply: number,
    params: SfsObject | null = null,
  ): InvitationReplyResponse {
    return new InvitationReplyResponse(inviteeId, null, reply, params, null)
  }

  /**
   * A reply that was invalid or late
   * @param error why it failed
   */
  public static failure(error: SfsError): InvitationReplyResponse {
    return new InvitationReplyResponse(-1, null, 0, null, error)
  }
}
