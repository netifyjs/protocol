import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { AzureNodeInfoEvent } from '../../../packet/event/azure/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The old cloud node notice
 * @class
 */
export class AzureNodeInfoEventFormat implements BalancingFormat<AzureNodeInfoEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.AZURE_NODE_INFO

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AzureNodeInfoEvent> = AzureNodeInfoEvent

  /**
   * Reads whatever the notice holds
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): AzureNodeInfoEvent {
    return AzureNodeInfoEvent.of(
      reader.value(ParameterCode.AZURE_NODE_INFO),
      reader.value(ParameterCode.AZURE_LOCAL_NODE_ID),
      reader.value(ParameterCode.AZURE_MASTER_NODE_ID),
    )
  }

  /**
   * Writes whatever the notice holds
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: AzureNodeInfoEvent, writer: ParameterWriter): void {
    writer
      .value(ParameterCode.AZURE_NODE_INFO, packet.nodeInfo)
      .value(ParameterCode.AZURE_LOCAL_NODE_ID, packet.localNodeId)
      .value(ParameterCode.AZURE_MASTER_NODE_ID, packet.masterNodeId)
  }
}
