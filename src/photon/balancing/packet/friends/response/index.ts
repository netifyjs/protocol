import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * Who is online and in which room, or why the search failed
 * @class
 */
export class FindFriendsResponse extends ReplyAdapter {
  /**
   * Whether each friend is online
   */
  public readonly online: readonly boolean[]

  /**
   * Room of each friend, or an empty text
   */
  public readonly rooms: readonly string[]

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param online whether each friend is online
   * @param rooms room of each friend, or an empty text
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    online: readonly boolean[],
    rooms: readonly string[],
  ) {
    super(returnCode, debugMessage)

    this.online = online
    this.rooms = rooms
  }

  /**
   * An answer in the order of the request
   * @param online whether each friend is online
   * @param rooms room of each friend, or an empty text
   */
  public static success(
    online: readonly boolean[],
    rooms: readonly string[],
  ): FindFriendsResponse {
    return new FindFriendsResponse(ErrorCode.OK, null, online, rooms)
  }

  /**
   * A search the server refused
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): FindFriendsResponse {
    return new FindFriendsResponse(returnCode, debugMessage, [], [])
  }
}
