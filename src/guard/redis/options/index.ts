import type { Logger } from '@netifyjs/netify'

import type { RedisLimitClient } from '../client/index.ts'
import type { RedisLimitFailure } from '../failure/index.ts'

/**
 * Settings for RedisLimitStore
 */
export type RedisLimitStoreOptions = {
  /**
   * Redis connection the Lua script runs on
   */
  readonly redis: RedisLimitClient

  /**
   * Key prefix shared across nodes, 'netify:limit' by default
   */
  readonly prefix?: string

  /**
   * Policy for Redis failures, 'fallback' by default
   */
  readonly onError?: RedisLimitFailure

  /**
   * Cap for the local fallback store
   */
  readonly fallbackMaxEntries?: number

  /**
   * Receives Redis failure warnings
   */
  readonly logger?: Logger
}
