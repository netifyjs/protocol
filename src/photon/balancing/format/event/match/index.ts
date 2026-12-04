import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { MatchEvent } from '../../../packet/event/match/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A match from the queue
 * @class
 */
export class MatchEventFormat implements BalancingFormat<MatchEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.MATCH

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<MatchEvent> = MatchEvent

  /**
   * Reads where the room lives
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): MatchEvent {
    return MatchEvent.of(
      reader.require(ParameterCode.ADDRESS).text(ParameterCode.ADDRESS) ?? '',
      reader.require(ParameterCode.ROOM_NAME).text(ParameterCode.ROOM_NAME) ??
        '',
    )
  }

  /**
   * Writes where the room lives
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: MatchEvent, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ADDRESS, packet.address)
      .text(ParameterCode.ROOM_NAME, packet.roomName)
  }
}
