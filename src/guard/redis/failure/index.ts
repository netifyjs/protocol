/**
 * How RedisLimitStore reacts if Redis is unreachable
 */
export type RedisLimitFailure = 'fallback' | 'deny' | 'allow' | 'throw'
