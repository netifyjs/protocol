/**
 * A client asking to be put in the zone's default room
 * @class
 */
export class AutoJoinRequest {
  /**
   * Room the client is in, -1 for none
   */
  public readonly room: number

  /**
   * @param room room the client is in
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * An auto join request
   * @param room room the client is in
   */
  public static of(room = -1): AutoJoinRequest {
    return new AutoJoinRequest(room)
  }
}
