/**
 * Asks to resize a room
 * @class
 */
export class ChangeRoomCapacityRequest {
  /**
   * Id of the room, -1 if missing
   */
  public readonly room: number

  /**
   * Most players it should hold
   */
  public readonly maxUsers: number

  /**
   * Most spectators it should hold
   */
  public readonly maxSpectators: number

  /**
   * @param room id of the room, -1 if missing
   * @param maxUsers most players it should hold
   * @param maxSpectators most spectators it should hold
   */
  private constructor(room: number, maxUsers: number, maxSpectators: number) {
    this.room = room
    this.maxUsers = maxUsers
    this.maxSpectators = maxSpectators
  }

  /**
   * A resize
   * @param room id of the room, -1 if missing
   * @param maxUsers most players it should hold
   * @param maxSpectators most spectators it should hold
   */
  public static of(
    room: number,
    maxUsers: number,
    maxSpectators: number,
  ): ChangeRoomCapacityRequest {
    return new ChangeRoomCapacityRequest(room, maxUsers, maxSpectators)
  }
}
