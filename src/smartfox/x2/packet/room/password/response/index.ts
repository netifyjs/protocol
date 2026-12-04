import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * Whether a room now needs a password, or why that did not change
 * @class
 */
export class ChangeRoomPasswordResponse {
  /**
   * Id of the room
   */
  public readonly room: number

  /**
   * Whether joiners need a password
   */
  public readonly passwordProtected: boolean

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room id of the room
   * @param passwordProtected whether joiners need a password
   * @param error why it failed, or null
   */
  private constructor(
    room: number,
    passwordProtected: boolean,
    error: SfsError | null,
  ) {
    this.room = room
    this.passwordProtected = passwordProtected
    this.error = error
  }

  /**
   * A password change that went through
   * @param room id of the room
   * @param passwordProtected whether joiners need a password
   */
  public static success(
    room: number,
    passwordProtected: boolean,
  ): ChangeRoomPasswordResponse {
    return new ChangeRoomPasswordResponse(room, passwordProtected, null)
  }

  /**
   * A password change the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): ChangeRoomPasswordResponse {
    return new ChangeRoomPasswordResponse(-1, false, error)
  }
}
