import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * Confirms a group was dropped, or says why not
 * @class
 */
export class UnsubscribeRoomGroupResponse {
  /**
   * Id of the group
   */
  public readonly group: string

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param group id of the group
   * @param error why it failed, or null
   */
  private constructor(group: string, error: SfsError | null) {
    this.group = group
    this.error = error
  }

  /**
   * A group the client stops hearing about
   * @param group id of the group
   */
  public static success(group: string): UnsubscribeRoomGroupResponse {
    return new UnsubscribeRoomGroupResponse(group, null)
  }

  /**
   * An unsubscription the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): UnsubscribeRoomGroupResponse {
    return new UnsubscribeRoomGroupResponse('', error)
  }
}
