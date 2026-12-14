import type { Session } from '../../dispatch/session/index.ts'

/**
 * Options for broadcasting a packet to a room
 */
export type RoomSendOptions<U = unknown> = {
  /**
   * Member to skip during the broadcast
   */
  readonly except?: Session<U>
}
