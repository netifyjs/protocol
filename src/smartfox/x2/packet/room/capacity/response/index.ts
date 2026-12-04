import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A room's new size, or why it stayed as it was
 * @class
 */
export class ChangeRoomCapacityResponse {
  /**
   * Id of the resized room
   */
  public readonly room: number

  /**
   * Most players it holds now
   */
  public readonly maxUsers: number

  /**
   * Most spectators it holds now
   */
  public readonly maxSpectators: number

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param room id of the resized room
   * @param maxUsers most players it holds now
   * @param maxSpectators most spectators it holds now
   * @param error why it failed, or null
   */
  private constructor(
    room: number,
    maxUsers: number,
    maxSpectators: number,
    error: SfsError | null,
  ) {
    this.room = room
    this.maxUsers = maxUsers
    this.maxSpectators = maxSpectators
    this.error = error
  }

  /**
   * A resize that went through
   * @param room id of the resized room
   * @param maxUsers most players it holds now
   * @param maxSpectators most spectators it holds now
   */
  public static success(
    room: number,
    maxUsers: number,
    maxSpectators: number,
  ): ChangeRoomCapacityResponse {
    return new ChangeRoomCapacityResponse(room, maxUsers, maxSpectators, null)
  }

  /**
   * A resize the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): ChangeRoomCapacityResponse {
    return new ChangeRoomCapacityResponse(-1, 0, 0, error)
  }
}
