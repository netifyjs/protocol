/**
 * Starts listening to a room group
 * @class
 */
export class SubscribeRoomGroupRequest {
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
   * A subscription
   * @param groupId name of the group
   */
  public static of(groupId: string): SubscribeRoomGroupRequest {
    return new SubscribeRoomGroupRequest(groupId)
  }
}
