import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { QueueStateEvent } from '../../../packet/event/queue/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A place in the matchmaking queue
 * @class
 */
export class QueueStateEventFormat implements BalancingFormat<QueueStateEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.QUEUE_STATE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<QueueStateEvent> = QueueStateEvent

  /**
   * Reads the place in the queue
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): QueueStateEvent {
    return QueueStateEvent.of(
      reader.require(ParameterCode.POSITION).int(ParameterCode.POSITION) ?? 0,
    )
  }

  /**
   * Writes the place in the queue
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: QueueStateEvent, writer: ParameterWriter): void {
    writer.int(ParameterCode.POSITION, packet.position)
  }
}
