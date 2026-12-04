import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { LeaveEvent } from '../../../packet/event/leave/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Somebody left the room
 * @class
 */
export class LeaveEventFormat implements BalancingFormat<LeaveEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.LEAVE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LeaveEvent> = LeaveEvent

  /**
   * Reads who left and who took over
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): LeaveEvent {
    return LeaveEvent.of(
      reader
        .require(ParameterCode.ACTOR_NUMBER)
        .int(ParameterCode.ACTOR_NUMBER) ?? 0,
      reader.ints(ParameterCode.ACTOR_LIST),
      reader.flag(ParameterCode.IS_INACTIVE) ?? false,
      reader.int(ParameterCode.MASTER_CLIENT_ID),
    )
  }

  /**
   * Writes who left and who took over
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: LeaveEvent, writer: ParameterWriter): void {
    writer
      .int(ParameterCode.ACTOR_NUMBER, packet.actorNumber)
      .ints(ParameterCode.ACTOR_LIST, packet.actors)
      .flag(ParameterCode.IS_INACTIVE, packet.isInactive ? true : null)
      .int(ParameterCode.MASTER_CLIENT_ID, packet.masterClientId)
  }
}
