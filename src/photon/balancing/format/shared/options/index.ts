import { ParameterCode } from '../../../code/parameter/index.ts'
import { RoomOptions } from '../../../entity/options/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Reads and writes the room options block of a create or join
 * @class
 */
export class RoomOptionsFormat {
  /**
   * Parameter codes of the block
   */
  private static readonly codes: readonly number[] = [
    ParameterCode.GAME_PROPERTIES,
    ParameterCode.ROOM_OPTION_FLAGS,
    ParameterCode.PLAYER_TTL,
    ParameterCode.EMPTY_ROOM_TTL,
    ParameterCode.PLUGINS,
    ParameterCode.CLEANUP_CACHE_ON_LEAVE,
    ParameterCode.CHECK_USER_ON_JOIN,
    ParameterCode.SUPPRESS_ROOM_EVENTS,
    ParameterCode.PUBLISH_USER_ID,
  ]

  /**
   * The options a request carries, or null
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): RoomOptions | null {
    const present = RoomOptionsFormat.codes.some((code: number): boolean =>
      reader.has(code),
    )
    if (!present) return null

    return RoomOptions.of(
      reader.table(ParameterCode.GAME_PROPERTIES),
      reader.int(ParameterCode.ROOM_OPTION_FLAGS),
      reader.int(ParameterCode.PLAYER_TTL),
      reader.int(ParameterCode.EMPTY_ROOM_TTL),
      reader.texts(ParameterCode.PLUGINS),
      reader.flag(ParameterCode.CLEANUP_CACHE_ON_LEAVE),
      reader.flag(ParameterCode.CHECK_USER_ON_JOIN),
      reader.flag(ParameterCode.SUPPRESS_ROOM_EVENTS),
      reader.flag(ParameterCode.PUBLISH_USER_ID),
    )
  }

  /**
   * Writes whatever the options hold
   * @param options what to write, or null
   * @param writer the request's parameters
   */
  public write(options: RoomOptions | null, writer: ParameterWriter): void {
    if (options === null) return

    writer
      .table(ParameterCode.GAME_PROPERTIES, options.gameProperties)
      .flag(ParameterCode.CLEANUP_CACHE_ON_LEAVE, options.cleanupCacheOnLeave)
      .flag(ParameterCode.CHECK_USER_ON_JOIN, options.checkUserOnJoin)
      .int(ParameterCode.PLAYER_TTL, options.playerTtl)
      .int(ParameterCode.EMPTY_ROOM_TTL, options.emptyRoomTtl)
      .flag(ParameterCode.SUPPRESS_ROOM_EVENTS, options.suppressRoomEvents)
      .texts(ParameterCode.PLUGINS, options.plugins)
      .flag(ParameterCode.PUBLISH_USER_ID, options.publishUserId)
      .int(ParameterCode.ROOM_OPTION_FLAGS, options.flags)
  }
}
