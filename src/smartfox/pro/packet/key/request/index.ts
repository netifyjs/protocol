/**
 * A client asking for a key to hash its password with
 * @class
 */
export class RandomKeyRequest {
  /**
   * Always -1
   */
  public readonly room: number

  /**
   * @param room always -1
   */
  private constructor(room: number) {
    this.room = room
  }

  /**
   * A key request
   * @param room always -1
   */
  public static of(room = -1): RandomKeyRequest {
    return new RandomKeyRequest(room)
  }
}
