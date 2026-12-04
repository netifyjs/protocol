/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { ManualDisconnectionRequest } from '../../../packet/disconnect/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * A deliberate disconnection from a client
 * @class
 */
export class ManualDisconnectionRequestFormat implements X2Format<ManualDisconnectionRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 26

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ManualDisconnectionRequest> =
    ManualDisconnectionRequest

  /**
   * Carries no parameters
   */
  public read(): ManualDisconnectionRequest {
    return ManualDisconnectionRequest.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
