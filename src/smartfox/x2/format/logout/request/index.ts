/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { LogoutRequest } from '../../../packet/logout/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * A logout from a client
 * @class
 */
export class LogoutRequestFormat implements X2Format<LogoutRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 2

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LogoutRequest> = LogoutRequest

  /**
   * Carries no parameters
   */
  public read(): LogoutRequest {
    return LogoutRequest.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
