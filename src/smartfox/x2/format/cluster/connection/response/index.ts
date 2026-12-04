import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { GameServerConnectionRequired } from '../../../../packet/cluster/connection/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Sends a client on to the game node holding its room
 * @class
 */
export class GameServerConnectionRequiredFormat implements X2Format<GameServerConnectionRequired> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id only the JavaScript client knows
   */
  public readonly action: number = 600

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GameServerConnectionRequired> =
    GameServerConnectionRequired

  /**
   * Reads where the game node is and how to get in
   * @param params the message's parameters
   */
  public read(params: SfsObject): GameServerConnectionRequired {
    return GameServerConnectionRequired.of(
      params.getUtfString('h') ?? '',
      params.getNumber('p') ?? 0,
      params.getUtfString('z') ?? '',
      params.getUtfString('at') ?? '',
    )
  }

  /**
   * Writes where the game node is and how to get in
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: GameServerConnectionRequired, params: SfsObject): void {
    params
      .putUtfString('h', packet.host)
      .putInt('p', packet.port)
      .putUtfString('z', packet.zone)
      .putUtfString('at', packet.token)
  }
}
