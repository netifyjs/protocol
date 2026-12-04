import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../../code/event/index.ts'
import { LobbyStatsEvent } from '../../../../packet/event/stats/lobby/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'
import { LobbyStatsFormat } from '../../../shared/stats/index.ts'
import type { ParameterWriter } from '../../../writer/index.ts'

/**
 * Player and room counts per lobby
 * @class
 */
export class LobbyStatsEventFormat implements BalancingFormat<LobbyStatsEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.LOBBY_STATS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LobbyStatsEvent> = LobbyStatsEvent

  /**
   * Handles the four parallel arrays
   */
  private readonly stats: LobbyStatsFormat = new LobbyStatsFormat()

  /**
   * Reads one entry per lobby
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): LobbyStatsEvent {
    return LobbyStatsEvent.of(this.stats.read(reader))
  }

  /**
   * Writes one entry per lobby
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: LobbyStatsEvent, writer: ParameterWriter): void {
    this.stats.write(packet.stats, writer)
  }
}
