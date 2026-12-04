/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { InitBuddyListRequest } from '../../../../packet/buddy/init/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy list start from a client
 * @class
 */
export class InitBuddyListRequestFormat implements X2Format<InitBuddyListRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 200

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<InitBuddyListRequest> = InitBuddyListRequest

  /**
   * Carries no parameters
   */
  public read(): InitBuddyListRequest {
    return InitBuddyListRequest.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
