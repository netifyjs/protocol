import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { PropertiesChangedEvent } from '../../../packet/event/properties/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Room or actor properties changed
 * @class
 */
export class PropertiesChangedEventFormat implements BalancingFormat<PropertiesChangedEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.PROPERTIES_CHANGED

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PropertiesChangedEvent> =
    PropertiesChangedEvent

  /**
   * Reads who changed what
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): PropertiesChangedEvent {
    return PropertiesChangedEvent.of(
      reader.int(ParameterCode.ACTOR_NUMBER) ?? 0,
      reader.int(ParameterCode.TARGET_ACTOR_NUMBER) ?? 0,
      reader
        .require(ParameterCode.PROPERTIES)
        .table(ParameterCode.PROPERTIES) ?? PhotonHashtable.of(),
    )
  }

  /**
   * Writes who changed what
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: PropertiesChangedEvent, writer: ParameterWriter): void {
    writer
      .int(ParameterCode.ACTOR_NUMBER, packet.actorNumber)
      .int(ParameterCode.TARGET_ACTOR_NUMBER, packet.targetActorNumber)
      .table(ParameterCode.PROPERTIES, packet.properties)
  }
}
