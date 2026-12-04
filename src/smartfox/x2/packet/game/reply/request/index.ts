import type { SfsObject } from '../../../../data/object/index.ts'

/**
 * Answers an invitation
 * @class
 */
export class InvitationReplyRequest {
  /**
   * Id of the invitation, -1 if missing
   */
  public readonly invitation: number

  /**
   * What the user answered
   */
  public readonly reply: number

  /**
   * Data sent with the answer, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param invitation id of the invitation, -1 if missing
   * @param reply what the user answered
   * @param params data sent with the answer, or null
   */
  private constructor(
    invitation: number,
    reply: number,
    params: SfsObject | null,
  ) {
    this.invitation = invitation
    this.reply = reply
    this.params = params
  }

  /**
   * An answer
   * @param invitation id of the invitation, -1 if missing
   * @param reply what the user answered
   * @param params data sent with the answer, or null
   */
  public static of(
    invitation: number,
    reply: number,
    params: SfsObject | null = null,
  ): InvitationReplyRequest {
    return new InvitationReplyRequest(invitation, reply, params)
  }
}
