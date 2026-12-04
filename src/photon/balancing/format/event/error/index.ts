import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { ErrorInfoEvent } from '../../../packet/event/error/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A warning from the server
 * @class
 */
export class ErrorInfoEventFormat implements BalancingFormat<ErrorInfoEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.ERROR_INFO

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ErrorInfoEvent> = ErrorInfoEvent

  /**
   * Reads the warning
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): ErrorInfoEvent {
    return ErrorInfoEvent.of(reader.text(ParameterCode.INFO) ?? '')
  }

  /**
   * Writes the warning under actor 0
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: ErrorInfoEvent, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.INFO, packet.info)
      .int(ParameterCode.ACTOR_NUMBER, 0)
  }
}
