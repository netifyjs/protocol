import { ParameterCode } from '../../../code/parameter/index.ts'
import { RoomEntry } from '../../../entity/entry/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Reads and writes what a Game Server answers to a create or join
 * @class
 */
export class RoomEntryFormat {
  /**
   * The room state a response carries, or null
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): RoomEntry | null {
    const actorNumber = reader.int(ParameterCode.ACTOR_NUMBER)
    if (actorNumber === null) return null

    return RoomEntry.of(
      actorNumber,
      reader.ints(ParameterCode.ACTOR_LIST),
      reader.table(ParameterCode.GAME_PROPERTIES),
      reader.table(ParameterCode.PLAYER_PROPERTIES),
      reader.int(ParameterCode.ROOM_OPTION_FLAGS),
    )
  }

  /**
   * Writes the room state
   * @param entry what to write, or null
   * @param writer the response's parameters
   */
  public write(entry: RoomEntry | null, writer: ParameterWriter): void {
    if (entry === null) return

    writer
      .int(ParameterCode.ACTOR_NUMBER, entry.actorNumber)
      .ints(ParameterCode.ACTOR_LIST, entry.actors)
      .table(ParameterCode.GAME_PROPERTIES, entry.gameProperties)
      .table(ParameterCode.PLAYER_PROPERTIES, entry.playerProperties)
      .int(ParameterCode.ROOM_OPTION_FLAGS, entry.flags)
  }
}
