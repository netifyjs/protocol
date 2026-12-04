import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks a Master which friends are online and where
 * @class
 */
export class FindFriendsRequest extends PacketAdapter {
  /**
   * User ids to look up
   */
  public readonly userIds: readonly string[]

  /**
   * Bits that narrow which rooms are reported, or null
   */
  public readonly options: number | null

  /**
   * @param userIds user ids to look up
   * @param options bits that narrow which rooms are reported, or null
   */
  private constructor(userIds: readonly string[], options: number | null) {
    super()

    this.userIds = userIds
    this.options = options
  }

  /**
   * A request about some users
   * @param userIds user ids to look up
   * @param options bits that narrow which rooms are reported, or null
   */
  public static of(
    userIds: readonly string[],
    options: number | null = null,
  ): FindFriendsRequest {
    return new FindFriendsRequest(userIds, options)
  }
}
