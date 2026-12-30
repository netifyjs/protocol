import type { SessionStore, StoredSession } from '../contract/index.ts'
import { SessionSigner } from '../signer/index.ts'

/**
 * The one Redis call the store makes, as Bun's client has it
 */
export type RedisSessionClient = {
  /**
   * Runs a command
   * @param command its name
   * @param args everything after the name
   */
  send(command: string, args: string[]): Promise<unknown>
}

/**
 * Where to keep sessions
 */
export type RedisSessionStoreOptions = {
  /**
   * Connected client
   */
  readonly redis: RedisSessionClient

  /**
   * Start of every key, netify:session: by default
   */
  readonly prefix?: string

  /**
   * Signs every session, 16 characters or more
   */
  readonly secret?: string | Uint8Array
}

/**
 * Keeps sessions in Redis, for servers on several machines
 * @class
 */
export class RedisSessionStore implements SessionStore {
  /**
   * Sessions written at once
   */
  private static readonly batch: number = 256

  /**
   * Connected client
   */
  private readonly redis: RedisSessionClient

  /**
   * Start of every key
   */
  private readonly prefix: string

  /**
   * Signs the sessions, or null
   */
  private readonly signer: SessionSigner | null

  /**
   * @param options where to keep sessions
   */
  public constructor(options: RedisSessionStoreOptions) {
    this.redis = options.redis
    this.prefix = options.prefix ?? 'netify:session:'
    this.signer = SessionSigner.of(options.secret)
  }

  /**
   * Sets a key for each session
   * @param sessions sessions to keep
   * @param timeout how long in ms
   */
  public async put(
    sessions: readonly StoredSession[],
    timeout: number,
  ): Promise<void> {
    const { batch } = RedisSessionStore
    for (let start = 0; start < sessions.length; start += batch) {
      await Promise.all(
        sessions
          .slice(start, start + batch)
          .map(({ key, bytes }: StoredSession): Promise<unknown> =>
            this.redis.send('SET', [
              this.prefix + key,
              RedisSessionStore.text(
                this.signer?.sign(key, bytes, timeout) ?? bytes,
              ),
              'PX',
              String(timeout),
            ]),
          ),
      )
    }
  }

  /**
   * Reads a session's key and deletes it
   * @param key name it was kept under
   */
  public async take(key: string): Promise<Uint8Array | null> {
    const value = await this.redis.send('GETDEL', [this.prefix + key])
    if (typeof value !== 'string') return null

    const bytes = Buffer.from(value, 'base64')
    return this.signer === null ? bytes : this.signer.open(key, bytes)
  }

  /**
   * Turns bytes into text Redis can keep
   * @param bytes the packed session
   */
  private static text(bytes: Uint8Array): string {
    const { buffer, byteOffset, byteLength } = bytes
    return Buffer.from(buffer, byteOffset, byteLength).toString('base64')
  }
}
