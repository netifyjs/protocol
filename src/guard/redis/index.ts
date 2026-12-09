import type { RedisClient } from 'bun'

import type { Logger } from '@netifyjs/netify'

import type { LimitStore } from '../limit/index.ts'
import { MemoryLimitStore } from '../memory/index.ts'

/**
 * How RedisLimitStore reacts if Redis is unreachable
 */
export type RedisLimitFailure = 'fallback' | 'deny' | 'allow' | 'throw'

/**
 * Minimal Redis client surface used by RedisLimitStore
 */
export type RedisLimitClient = Pick<RedisClient, 'send'>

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

/**
 * Distributed rate limit store backed by atomic Redis GCRA
 * @class
 */
export class RedisLimitStore implements LimitStore {
  /**
   * Default key prefix
   */
  public static readonly defaultPrefix: string = 'netify:limit'

  /**
   * Atomic GCRA check using Redis server time and automatic expiry
   */
  private static readonly takeScript: string = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local count = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local cost = tonumber(ARGV[3]) or 1
if cost <= 0 or cost > count then
  return 0
end
local interval = window / count
local emission = interval * cost
local stored = tonumber(redis.call('GET', KEYS[1]))
local due = stored or now
local start = due > now and due or now
if start - now > window - emission + 0.001 then
  return 0
end
local nextDue = start + emission
local ttl = math.max(1, math.ceil(nextDue - now))
redis.call('SET', KEYS[1], string.format('%.3f', nextDue), 'PX', ttl)
return 1`

  /**
   * Connection the commands run on
   */
  private readonly redis: RedisLimitClient

  /**
   * Prefix placed before every key
   */
  private readonly prefix: string

  /**
   * Policy used if Redis throws
   */
  private readonly onError: RedisLimitFailure

  /**
   * Local fallback store for transient Redis failures
   */
  private readonly fallback: MemoryLimitStore

  /**
   * Optional warning logger, or null
   */
  private readonly logger: Logger | null

  /**
   * Sets up a distributed rate limit store
   * @param options Redis connection and failure policy
   */
  public constructor(options: RedisLimitStoreOptions) {
    const reason = RedisLimitStore.refusal(options)
    if (reason !== null) throw new Error(reason)

    this.redis = options.redis
    this.prefix = options.prefix ?? RedisLimitStore.defaultPrefix
    this.onError = options.onError ?? 'fallback'
    this.fallback = new MemoryLimitStore(options.fallbackMaxEntries)
    this.logger = options.logger ?? null
  }

  /**
   * Counts a packet against a key across all nodes
   * @param key who or what is counted
   * @param count most units in a window
   * @param window how long a window lasts, in ms
   * @param cost units consumed by this packet, 1 by default
   */
  public async take(
    key: string,
    count: number,
    window: number,
    cost = 1,
  ): Promise<boolean> {
    if (!Number.isFinite(cost) || cost <= 0 || cost > count) return false

    try {
      const result: unknown = await this.redis.send('EVAL', [
        RedisLimitStore.takeScript,
        '1',
        `${this.prefix}:${key}`,
        String(count),
        String(window),
        String(cost),
      ])
      return result === 1 || result === '1'
    } catch (err) {
      this.logger?.warn({ err }, 'Redis limit check failed')
      return this.recover(key, count, window, cost, err)
    }
  }

  /**
   * Applies the configured failure policy after a Redis error
   * @param key who or what is counted
   * @param count most units in a window
   * @param window how long a window lasts, in ms
   * @param cost units consumed by this packet
   * @param cause underlying Redis error
   */
  private recover(
    key: string,
    count: number,
    window: number,
    cost: number,
    cause: unknown,
  ): boolean {
    if (this.onError === 'throw') {
      throw new Error('Limit store failed', { cause })
    }

    if (this.onError === 'allow') return true
    if (this.onError === 'deny') return false

    return this.fallback.take(key, count, window, cost)
  }

  /**
   * Checks the prefix and fallback capacity, or null
   * @param options caller settings
   */
  private static refusal(options: RedisLimitStoreOptions): string | null {
    const prefix = options.prefix ?? RedisLimitStore.defaultPrefix
    if (prefix.length === 0 || /\s/.test(prefix)) {
      return 'Limit prefix is invalid'
    }

    if (
      options.fallbackMaxEntries !== undefined &&
      (!Number.isInteger(options.fallbackMaxEntries) ||
        options.fallbackMaxEntries < 1)
    ) {
      return 'Limit store size is invalid'
    }

    return null
  }
}
