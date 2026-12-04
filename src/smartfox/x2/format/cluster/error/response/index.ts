/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { LoadBalancerError } from '../../../../packet/cluster/error/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * Says the cluster had no game node to offer
 * @class
 */
export class LoadBalancerErrorFormat implements X2Format<LoadBalancerError> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id only the JavaScript client knows
   */
  public readonly action: number = 1600

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<LoadBalancerError> = LoadBalancerError

  /**
   * Takes nothing from the parameters
   */
  public read(): LoadBalancerError {
    return LoadBalancerError.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
