import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SpectatorToPlayerRequest } from '../../../../packet/seat/player/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A switch from spectator to player
 * @class
 */
export class SpectatorToPlayerRequestFormat implements X2Format<SpectatorToPlayerRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 17

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SpectatorToPlayerRequest> =
    SpectatorToPlayerRequest

  /**
   * Reads the room
   * @param params the message's parameters
   */
  public read(params: SfsObject): SpectatorToPlayerRequest {
    return SpectatorToPlayerRequest.of(params.getNumber('r') ?? -1)
  }

  /**
   * Writes the room
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SpectatorToPlayerRequest, params: SfsObject): void {
    params.putInt('r', packet.room)
  }
}
