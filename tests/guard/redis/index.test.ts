import { afterAll, describe, expect, test } from 'bun:test'

import { RedisClient } from 'bun'

import { RedisLimitStore } from '../../../src/index.ts'

const url = Bun.env['REDIS_URL'] ?? ''
const redis = url === '' ? null : new RedisClient(url)

afterAll((): void => {
  redis?.close()
})

describe.skipIf(redis === null)('RedisLimitStore integration', (): void => {
  test('enforces atomic GCRA limits and weighted costs against Redis', async (): Promise<void> => {
    const client = redis ?? new RedisClient()
    const prefix = `netify:test:${crypto.randomUUID()}`
    const store = new RedisLimitStore({
      /**
       * Live Redis connection
       */
      redis: client,
      /**
       * Unique test namespace
       */
      prefix,
      /**
       * Throw on unexpected Redis failures
       */
      onError: 'throw',
    })

    expect<boolean>(await store.take('ada', 2, 200)).toBe(true)
    expect<boolean>(await store.take('ada', 2, 200)).toBe(true)
    expect<boolean>(await store.take('ada', 2, 200)).toBe(false)
    expect<boolean>(await store.take('bo', 2, 200)).toBe(true)

    await Bun.sleep(130)
    expect<boolean>(await store.take('ada', 2, 200)).toBe(true)

    expect<boolean>(await store.take('heavy', 10, 500, 6)).toBe(true)
    expect<boolean>(await store.take('heavy', 10, 500, 4)).toBe(true)
    expect<boolean>(await store.take('heavy', 10, 500, 1)).toBe(false)
  })
})
