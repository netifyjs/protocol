/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { ReconnectionFailureEvent } from '../../../packet/event/reconnection/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Says a dropped session can no longer be resumed
 * @class
 */
export class ReconnectionFailureEventFormat implements X2Format<ReconnectionFailureEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id only the C++ client knows
   */
  public readonly action: number = 1006

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ReconnectionFailureEvent> =
    ReconnectionFailureEvent

  /**
   * Takes nothing from the parameters
   */
  public read(): ReconnectionFailureEvent {
    return ReconnectionFailureEvent.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
