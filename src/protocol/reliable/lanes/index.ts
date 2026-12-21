import type { PacketType } from '../../../dispatch/route/index.ts'

/**
 * Which reliable UDP lane each packet goes out on
 */
export type PacketLanes = {
  /**
   * Lane for packets not listed, 0 by default
   */
  readonly lane?: number

  /**
   * Lanes for particular packet classes
   */
  readonly lanes?: ReadonlyMap<PacketType<unknown>, number>
}
