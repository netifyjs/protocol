import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { QuickJoinGameResponse } from '../../../../packet/game/quick/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Why a quick join found no game
 * @class
 */
export class QuickJoinGameResponseFormat implements X2Format<QuickJoinGameResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 303

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<QuickJoinGameResponse> =
    QuickJoinGameResponse

  /**
   * Reads the error if there is one
   * @param params the message's parameters
   */
  public read(params: SfsObject): QuickJoinGameResponse {
    const error = SfsError.read(params)

    return error === null
      ? QuickJoinGameResponse.success()
      : QuickJoinGameResponse.failure(error)
  }

  /**
   * Writes the error if there is one
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: QuickJoinGameResponse, params: SfsObject): void {
    if (packet.error !== null) packet.error.write(params)
  }
}
