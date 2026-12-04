import type { RoomVariable } from '../../../../entity/variable/room/index.ts'

/**
 * Room variables that changed
 * @class
 */
export class SetRoomVariablesResponse {
  /**
   * Id of the room they belong to
   */
  public readonly room: number

  /**
   * The ones that changed
   */
  public readonly variables: readonly RoomVariable[]

  /**
   * @param room id of the room they belong to
   * @param variables the ones that changed
   */
  private constructor(room: number, variables: readonly RoomVariable[]) {
    this.room = room
    this.variables = variables
  }

  /**
   * A room variable update
   * @param room id of the room they belong to
   * @param variables the ones that changed
   */
  public static of(
    room: number,
    variables: readonly RoomVariable[],
  ): SetRoomVariablesResponse {
    return new SetRoomVariablesResponse(room, variables)
  }
}
