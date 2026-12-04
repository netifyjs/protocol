/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { PingPongResponse } from '../../../packet/ping/response/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * The echo a client times its lag with
 * @class
 */
export class PingPongResponseFormat implements X2Format<PingPongResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 29

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PingPongResponse> = PingPongResponse

  /**
   * Takes nothing from the parameters
   */
  public read(): PingPongResponse {
    return PingPongResponse.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
