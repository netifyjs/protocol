import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../../code/event/index.ts'
import { ParameterCode } from '../../../../code/parameter/index.ts'
import { AppStatsEvent } from '../../../../packet/event/stats/app/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * Player and room counts of the application
 * @class
 */
export class AppStatsEventFormat implements BalancingFormat<AppStatsEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.APP_STATS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AppStatsEvent> = AppStatsEvent

  /**
   * Reads the three counts
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): AppStatsEvent {
    return AppStatsEvent.of(
      reader.require(ParameterCode.PEER_COUNT).int(ParameterCode.PEER_COUNT) ??
        0,
      reader.require(ParameterCode.GAME_COUNT).int(ParameterCode.GAME_COUNT) ??
        0,
      reader
        .require(ParameterCode.MASTER_PEER_COUNT)
        .int(ParameterCode.MASTER_PEER_COUNT) ?? 0,
    )
  }

  /**
   * Writes the three counts
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: AppStatsEvent, writer: ParameterWriter): void {
    writer
      .int(ParameterCode.PEER_COUNT, packet.peerCount)
      .int(ParameterCode.GAME_COUNT, packet.gameCount)
      .int(ParameterCode.MASTER_PEER_COUNT, packet.masterPeerCount)
  }
}
