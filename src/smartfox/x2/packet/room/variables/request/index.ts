import type { RoomVariable } from '../../../../entity/variable/room/index.ts'

/**
 * Sets or changes variables on a room
 * @class
 */
export class SetRoomVariablesRequest {
  /**
   * Variables to set
   */
  public readonly variables: readonly RoomVariable[]

  /**
   * Id of the room, -1 if missing
   */
  public readonly room: number

  /**
   * @param variables variables to set
   * @param room id of the room, -1 if missing
   */
  private constructor(variables: readonly RoomVariable[], room: number) {
    this.variables = variables
    this.room = room
  }

  /**
   * A room variable update
   * @param variables variables to set
   * @param room id of the room, -1 if missing
   */
  public static of(
    variables: readonly RoomVariable[],
    room: number,
  ): SetRoomVariablesRequest {
    return new SetRoomVariablesRequest(variables, room)
  }
}
