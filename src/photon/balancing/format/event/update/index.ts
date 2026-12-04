import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { GameListUpdateEvent } from '../../../packet/event/update/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Changes to the room list of a lobby
 * @class
 */
export class GameListUpdateEventFormat implements BalancingFormat<GameListUpdateEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.GAME_LIST_UPDATE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GameListUpdateEvent> = GameListUpdateEvent

  /**
   * Reads the rooms
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): GameListUpdateEvent {
    return GameListUpdateEvent.of(
      reader.require(ParameterCode.GAME_LIST).table(ParameterCode.GAME_LIST) ??
        PhotonHashtable.of(),
    )
  }

  /**
   * Writes the rooms
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: GameListUpdateEvent, writer: ParameterWriter): void {
    writer.table(ParameterCode.GAME_LIST, packet.games)
  }
}
