import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks to join and leave interest groups
 * @class
 */
export class ChangeGroupsRequest extends PacketAdapter {
  /**
   * Interest groups to leave, or null
   */
  public readonly remove: Uint8Array | null

  /**
   * Interest groups to join, or null
   */
  public readonly add: Uint8Array | null

  /**
   * @param remove interest groups to leave, or null
   * @param add interest groups to join, or null
   */
  private constructor(remove: Uint8Array | null, add: Uint8Array | null) {
    super()

    this.remove = remove
    this.add = add
  }

  /**
   * A request to change groups
   * @param remove interest groups to leave, or null
   * @param add interest groups to join, or null
   */
  public static of(
    remove: Uint8Array | null,
    add: Uint8Array | null,
  ): ChangeGroupsRequest {
    return new ChangeGroupsRequest(remove, add)
  }
}
