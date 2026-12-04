import type { RoomVariable } from '../../../../variable/index.ts'

/**
 * A client changing a room's variables
 * @class
 */
export class RoomVariablesRequest {
  /**
   * Room whose variables change
   */
  public readonly room: number

  /**
   * What to set, with each one's flags
   */
  public readonly variables: readonly RoomVariable[]

  /**
   * Whether the sender becomes the owner
   */
  public readonly owned: boolean

  /**
   * @param room room whose variables change
   * @param variables what to set
   * @param owned whether the sender becomes the owner
   */
  private constructor(
    room: number,
    variables: readonly RoomVariable[],
    owned: boolean,
  ) {
    this.room = room
    this.variables = variables
    this.owned = owned
  }

  /**
   * A room variable change
   * @param room room whose variables change
   * @param variables what to set
   * @param owned whether the sender becomes the owner
   */
  public static of(
    room: number,
    variables: readonly RoomVariable[],
    owned: boolean,
  ): RoomVariablesRequest {
    return new RoomVariablesRequest(room, variables, owned)
  }
}
