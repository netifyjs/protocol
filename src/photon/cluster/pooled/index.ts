import type { WorkerPool } from '@netifyjs/netify'

import type {
  AuthenticationAttempt,
  AuthenticationProvider,
} from '../../authentication/provider/index.ts'
import { AuthenticationResult } from '../../authentication/result/index.ts'
import { ValueBytes } from '../value/index.ts'

/**
 * A login as it crosses to a worker thread
 */
export type PooledAttempt = Omit<AuthenticationAttempt, 'data'> & {
  /**
   * What the client sent along as bytes, or null
   */
  readonly data: Uint8Array | null
}

/**
 * Checks logins on worker threads
 * @class
 */
export class PooledProvider implements AuthenticationProvider {
  /**
   * Threads that run the checks and answer with a service's JSON
   */
  private readonly pool: WorkerPool<PooledAttempt, string>

  /**
   * @param pool threads that run the checks and answer with a service's JSON
   */
  public constructor(pool: WorkerPool<PooledAttempt, string>) {
    this.pool = pool
  }

  /**
   * A login as a worker thread reads it
   * @param pooled what crossed over
   */
  public static attempt(pooled: PooledAttempt): AuthenticationAttempt {
    return { ...pooled, data: ValueBytes.read(pooled.data) }
  }

  /**
   * Runs one login on a worker thread
   * @param attempt what the client sent
   */
  public async authenticate(
    attempt: AuthenticationAttempt,
  ): Promise<AuthenticationResult> {
    const pooled: PooledAttempt = {
      ...attempt,
      data: ValueBytes.write(attempt.data),
    }

    let answer: string
    try {
      answer = await this.pool.run(pooled)
    } catch (cause) {
      throw new Error('Authentication worker failed', { cause })
    }

    return AuthenticationResult.parse(answer)
  }
}
