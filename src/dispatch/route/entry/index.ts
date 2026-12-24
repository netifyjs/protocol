import type { RouteMethod } from '../method/index.ts'
import type { PacketType } from '../../../packet/type/index.ts'

/**
 * What a decorated method answers to
 */
export type Route = {
  /**
   * Packet class it takes
   */
  readonly type: PacketType<unknown>

  /**
   * Key within that class, or null
   */
  readonly key: string | number | null

  /**
   * Whether it listens for an event
   */
  readonly event: boolean

  /**
   * The method itself
   */
  readonly method: RouteMethod
}
