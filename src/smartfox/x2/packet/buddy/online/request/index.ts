/**
 * Shows or hides the sender in buddy lists
 * @class
 */
export class GoOnlineRequest {
  /**
   * Whether buddies should see them as online
   */
  public readonly online: boolean

  /**
   * @param online whether buddies should see them as online
   */
  private constructor(online: boolean) {
    this.online = online
  }

  /**
   * A change of online state
   * @param online whether buddies should see them as online
   */
  public static of(online: boolean): GoOnlineRequest {
    return new GoOnlineRequest(online)
  }
}
