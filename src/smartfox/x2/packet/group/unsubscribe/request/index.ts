/**
 * Stops listening to a room group
 * @class
 */
export class UnsubscribeRoomGroupRequest {
  /**
   * Name of the group
   */
  public readonly groupId: string

  /**
   * @param groupId name of the group
   */
  private constructor(groupId: string) {
    this.groupId = groupId
  }

  /**
   * An end to a subscription
   * @param groupId name of the group
   */
  public static of(groupId: string): UnsubscribeRoomGroupRequest {
    return new UnsubscribeRoomGroupRequest(groupId)
  }
}
