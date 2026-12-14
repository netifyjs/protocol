import type { ShardLink, ShardMap } from '@netifyjs/netify'

import type { LimitStore } from '../../../guard/limit/index.ts'

/**
 * Where players move between shards
 */
export type HandoffOptions = {
  /**
   * The shard's link to the others, needed on servers
   */
  readonly link?: ShardLink

  /**
   * Which port each shard listens on, needed on servers
   */
  readonly shards?: ShardMap

  /**
   * Host clients reach the other shards on, the one they used by default
   */
  readonly host?: string

  /**
   * Rate limit store for arrival claims, an in-process store by default
   */
  readonly store?: LimitStore

  /**
   * Allows client shard redirects to a different host, false by default
   */
  readonly allowCrossHostMove?: boolean
}
