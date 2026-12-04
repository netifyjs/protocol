import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { JoinEvent } from '../../../packet/event/join/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Somebody entered the room
 * @class
 */
export class JoinEventFormat implements BalancingFormat<JoinEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.JOIN

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinEvent> = JoinEvent

  /**
   * Reads who entered and who's there
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): JoinEvent {
    return JoinEvent.of(
      reader
        .require(ParameterCode.ACTOR_NUMBER)
        .int(ParameterCode.ACTOR_NUMBER) ?? 0,
      reader.ints(ParameterCode.ACTOR_LIST),
      reader.table(ParameterCode.PLAYER_PROPERTIES),
    )
  }

  /**
   * Writes who entered and who's there
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: JoinEvent, writer: ParameterWriter): void {
    writer
      .int(ParameterCode.ACTOR_NUMBER, packet.actorNumber)
      .table(ParameterCode.PLAYER_PROPERTIES, packet.playerProperties)
      .ints(ParameterCode.ACTOR_LIST, packet.actors)
  }
}
