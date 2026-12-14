import type { ShardLink, SlowConsumerOptions } from '@netifyjs/netify'

import type { Protocol } from '../../protocol/index.ts'

/**
 * Limits and cluster settings for a named room manager
 */
export type PacketRoomsOptions = {
  /**
   * Protocol encoding room broadcasts, taken from joining sessions by default
   */
  readonly protocol?: Protocol

  /**
   * Most active rooms allowed at once, 0 for unlimited
   */
  readonly maxRooms?: number

  /**
   * Most members allowed in a single room, 0 for unlimited
   */
  readonly maxMembersPerRoom?: number

  /**
   * Most rooms a single session may belong to, 0 for unlimited
   */
  readonly maxRoomsPerSession?: number

  /**
   * Maximum room name length in UTF-16 code units, 256 by default, 0 for unlimited
   */
  readonly maxNameLength?: number

  /**
   * Backpressure policy applied to every room group
   */
  readonly slowConsumer?: SlowConsumerOptions

  /**
   * Shard link bridging rooms across cluster nodes
   */
  readonly link?: ShardLink

  /**
   * Prefix for shard link topics, 'netify:rooms:' by default
   */
  readonly topicPrefix?: string
}
