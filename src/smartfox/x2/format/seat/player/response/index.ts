import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { SpectatorToPlayerResponse } from '../../../../packet/seat/player/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A spectator who took a player seat, or why they could not
 * @class
 */
export class SpectatorToPlayerResponseFormat implements X2Format<SpectatorToPlayerResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 17

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SpectatorToPlayerResponse> =
    SpectatorToPlayerResponse

  /**
   * Reads the room, the user and their new seat, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): SpectatorToPlayerResponse {
    const error = SfsError.read(params)
    if (error !== null) return SpectatorToPlayerResponse.failure(error)

    return SpectatorToPlayerResponse.success(
      params.getNumber('r') ?? -1,
      params.getNumber('u') ?? -1,
      params.getNumber('p') ?? 0,
    )
  }

  /**
   * Writes the room, the user and their new seat, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SpectatorToPlayerResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putInt('r', packet.room)
      .putInt('u', packet.user)
      .putShort('p', packet.playerId)
  }
}
