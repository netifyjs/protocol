import type { InvalidAction } from '../action/index.ts'

/**
 * Policy for handling invalid framed inbound packets
 */
export type InvalidOptions = {
  /**
   * How to respond to an invalid packet, close by default
   */
  readonly action?: InvalidAction

  /**
   * Maximum invalid packets per session before disconnecting, 0 for unlimited
   */
  readonly maxPerSession?: number
}
