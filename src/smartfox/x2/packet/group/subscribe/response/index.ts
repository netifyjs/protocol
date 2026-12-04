import type { Room } from '../../../../entity/room/index.ts'
import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * A group's rooms for a new subscriber, or why they were refused
 * @class
 */
export class SubscribeRoomGroupResponse {
  /**
   * Id of the group
   */
  public readonly group: string

  /**
   * Rooms the group has right now
   */
  public readonly rooms: readonly Room[]

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param group id of the group
   * @param rooms rooms the group has right now
   * @param error why it failed, or null
   */
  private constructor(
    group: string,
    rooms: readonly Room[],
    error: SfsError | null,
  ) {
    this.group = group
    this.rooms = rooms
    this.error = error
  }

  /**
   * A subscription that went through
   * @param group id of the group
   * @param rooms rooms the group has right now
   */
  public static success(
    group: string,
    rooms: readonly Room[],
  ): SubscribeRoomGroupResponse {
    return new SubscribeRoomGroupResponse(group, rooms, null)
  }

  /**
   * A subscription the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): SubscribeRoomGroupResponse {
    return new SubscribeRoomGroupResponse('', [], error)
  }
}
