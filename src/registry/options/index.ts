import type { ShardLink } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'

/**
 * Limits, eviction hooks and cluster settings for a session registry
 */
export type SessionRegistryOptions<U = unknown> = {
  /**
   * Wire protocol encoding direct cross-shard packets, required with a link
   */
  readonly protocol?: Protocol

  /**
   * Shard link bridging presence and direct delivery across nodes
   */
  readonly link?: ShardLink

  /**
   * Prefix for shard link topics, 'netify:registry:' by default
   */
  readonly topicPrefix?: string

  /**
   * Whether a new login evicts an existing session with the same id, true by default
   */
  readonly evictDuplicates?: boolean

  /**
   * Callback fired right before an evicted or kicked session is closed
   * @param session session being closed
   * @param id registered user identifier
   * @param reason optional kick reason
   */
  readonly onEvict?: (session: Session<U>, id: string, reason?: string) => void

  /**
   * Most local sessions tracked at once, 0 for unlimited
   */
  readonly maxSessions?: number

  /**
   * Maximum user id length in UTF-16 code units, 256 by default, 0 for unlimited
   */
  readonly maxIdLength?: number
}
