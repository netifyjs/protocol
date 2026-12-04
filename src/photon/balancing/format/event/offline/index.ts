import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { GameServerOfflineEvent } from '../../../packet/event/offline/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A Game Server is going away
 * @class
 */
export class GameServerOfflineEventFormat implements BalancingFormat<GameServerOfflineEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.GAME_SERVER_OFFLINE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GameServerOfflineEvent> =
    GameServerOfflineEvent

  /**
   * Reads the time left
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): GameServerOfflineEvent {
    return GameServerOfflineEvent.of(
      reader.int(ParameterCode.GAME_SERVER_OFFLINE_TIME_LEFT) ?? 0,
    )
  }

  /**
   * Writes the time left
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: GameServerOfflineEvent, writer: ParameterWriter): void {
    writer.int(ParameterCode.GAME_SERVER_OFFLINE_TIME_LEFT, packet.timeLeft)
  }
}
