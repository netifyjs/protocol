import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { PlayerToSpectatorRequest } from '../../../../packet/seat/spectator/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A switch from player to spectator
 * @class
 */
export class PlayerToSpectatorRequestFormat implements X2Format<PlayerToSpectatorRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 18

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PlayerToSpectatorRequest> =
    PlayerToSpectatorRequest

  /**
   * Reads the room
   * @param params the message's parameters
   */
  public read(params: SfsObject): PlayerToSpectatorRequest {
    return PlayerToSpectatorRequest.of(params.getNumber('r') ?? -1)
  }

  /**
   * Writes the room
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: PlayerToSpectatorRequest, params: SfsObject): void {
    params.putInt('r', packet.room)
  }
}
