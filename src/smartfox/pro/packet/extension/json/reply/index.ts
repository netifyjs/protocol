/**
 * A JSON message for a client
 * @class
 */
export class JsonReply {
  /**
   * Room it concerns, -1 for none
   */
  public readonly room: number

  /**
   * The object clients receive
   */
  public readonly data: unknown

  /**
   * @param room room it concerns
   * @param data the object clients receive
   */
  private constructor(room: number, data: unknown) {
    this.room = room
    this.data = data
  }

  /**
   * A JSON message for a client
   * @param room room it concerns
   * @param data the object clients receive
   */
  public static of(room: number, data: unknown): JsonReply {
    return new JsonReply(room, data)
  }
}
