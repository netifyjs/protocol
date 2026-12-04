import type { Vec3D } from '../../../../entity/vector/index.ts'

/**
 * Moves the sender inside an MMO room
 * @class
 */
export class SetUserPositionRequest {
  /**
   * Where the user now is, or null
   */
  public readonly position: Vec3D | null

  /**
   * Id of the MMO room, -1 if missing
   */
  public readonly room: number

  /**
   * @param position where the user now is, or null
   * @param room id of the MMO room, -1 if missing
   */
  private constructor(position: Vec3D | null, room: number) {
    this.position = position
    this.room = room
  }

  /**
   * A move
   * @param position where the user now is, or null
   * @param room id of the MMO room, -1 if missing
   */
  public static of(
    position: Vec3D | null,
    room: number,
  ): SetUserPositionRequest {
    return new SetUserPositionRequest(position, room)
  }
}
