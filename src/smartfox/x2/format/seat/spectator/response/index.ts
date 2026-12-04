import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { PlayerToSpectatorResponse } from '../../../../packet/seat/spectator/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A player who went back to watching, or why they could not
 * @class
 */
export class PlayerToSpectatorResponseFormat implements X2Format<PlayerToSpectatorResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 18

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PlayerToSpectatorResponse> =
    PlayerToSpectatorResponse

  /**
   * Reads the room and the user, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): PlayerToSpectatorResponse {
    const error = SfsError.read(params)
    if (error !== null) return PlayerToSpectatorResponse.failure(error)

    return PlayerToSpectatorResponse.success(
      params.getNumber('r') ?? -1,
      params.getNumber('u') ?? -1,
    )
  }

  /**
   * Writes the room and the user, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: PlayerToSpectatorResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params.putInt('r', packet.room).putInt('u', packet.user)
  }
}
