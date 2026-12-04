import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { CustomEvent } from '../../../packet/event/custom/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * An event raised by a client
 * @class
 */
export class CustomEventFormat implements BalancingFormat<CustomEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Stands in for the code each event brings
   */
  public readonly code: number = 0

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CustomEvent> = CustomEvent

  /**
   * Reads the sender and the content
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): CustomEvent {
    return CustomEvent.of(
      reader.code,
      reader.int(ParameterCode.ACTOR_NUMBER) ?? -1,
      reader.value(ParameterCode.DATA),
    )
  }

  /**
   * Writes the sender and the content under the event's own code
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: CustomEvent, writer: ParameterWriter): void {
    writer
      .as(packet.code)
      .int(ParameterCode.ACTOR_NUMBER, packet.sender)
      .value(ParameterCode.DATA, packet.data)
  }
}
