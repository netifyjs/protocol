import type { SlowConsumerOptions } from '@netifyjs/netify'

/**
 * Settings for a packet group
 */
export type PacketGroupOptions = {
  /**
   * Backpressure policy for unwritable members
   */
  readonly slowConsumer?: SlowConsumerOptions
}
