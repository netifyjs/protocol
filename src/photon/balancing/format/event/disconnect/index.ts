import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { DisconnectEvent } from '../../../packet/event/disconnect/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The old Hive disconnect notice
 * @class
 */
export class DisconnectEventFormat implements BalancingFormat<DisconnectEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.DISCONNECT

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<DisconnectEvent> = DisconnectEvent

  /**
   * Parameter the reason travels under
   */
  private static readonly reason: number = ParameterCode.DISCONNECT_REASON

  /**
   * Reads the reason
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): DisconnectEvent {
    return DisconnectEvent.of(reader.value(DisconnectEventFormat.reason))
  }

  /**
   * Writes the reason
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: DisconnectEvent, writer: ParameterWriter): void {
    writer.value(DisconnectEventFormat.reason, packet.reason)
  }
}
