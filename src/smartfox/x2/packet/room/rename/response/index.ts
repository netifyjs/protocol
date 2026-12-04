import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A room's new name, or why it kept the old one
 * @class
 */
export class ChangeRoomNameResponse {
  /**
   * Id of the renamed room
   */
  public readonly room: number

  /**
   * What it is called now
   */
  public readonly name: string

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room id of the renamed room
   * @param name what it is called now
   * @param error why it failed, or null
   */
  private constructor(room: number, name: string, error: SfsError | null) {
    this.room = room
    this.name = name
    this.error = error
  }

  /**
   * A rename that went through
   * @param room id of the renamed room
   * @param name what it is called now
   */
  public static success(room: number, name: string): ChangeRoomNameResponse {
    return new ChangeRoomNameResponse(room, name, null)
  }

  /**
   * A rename the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): ChangeRoomNameResponse {
    return new ChangeRoomNameResponse(-1, '', error)
  }
}
