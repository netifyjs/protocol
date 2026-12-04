/**
 * Tells a client its room was not created
 * @class
 */
export class CreateRoomRefused {
  /**
   * Shown to the user
   */
  public readonly reason: string

  /**
   * @param reason shown to the user
   */
  private constructor(reason: string) {
    this.reason = reason
  }

  /**
   * A failed room creation
   * @param reason shown to the user
   */
  public static of(reason: string): CreateRoomRefused {
    return new CreateRoomRefused(reason)
  }
}
