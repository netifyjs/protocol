import type { Channel, ChannelHandler } from '@netifyjs/netify'

/**
 * How a session takes a broadcast, as raw socket bytes, through its pipeline or encoded for it alone
 */
export type Reach = 'socket' | 'pipeline' | 'packet'

/**
 * What a protocol supplies so its sessions can live on another shard
 */
export type Portable<S = unknown> = {
  /**
   * What a session knew before it moved
   * @param channel the connection that's moving
   */
  carry(channel: Channel): S

  /**
   * Gives a moved session what it knew
   * @param channel the connection on its new shard
   * @param state what carry returned
   */
  adopt(channel: Channel, state: S): void

  /**
   * Whether a handler stops once the session moved
   * @param handler one of the connection's handlers
   */
  retires(handler: ChannelHandler): boolean

  /**
   * How a session takes a broadcast
   * @param channel the connection
   */
  reach(channel: Channel): Reach

  /**
   * A packet as bytes every session can share, or null
   * @param packet what's being broadcast
   */
  encode(packet: unknown): Uint8Array | null
}
