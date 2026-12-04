/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { PingPongRequest } from '../../../packet/ping/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * A ping from a client
 * @class
 */
export class PingPongRequestFormat implements X2Format<PingPongRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 29

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<PingPongRequest> = PingPongRequest

  /**
   * Carries no parameters
   */
  public read(): PingPongRequest {
    return PingPongRequest.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
