/**
 * A session on its way to the next server
 */
export type StoredSession = {
  /**
   * Name to keep it under
   */
  readonly key: string

  /**
   * The session itself
   */
  readonly bytes: Uint8Array
}

/**
 * Holds sessions between two servers
 */
export type SessionStore = {
  /**
   * Keeps sessions for a while
   * @param sessions sessions to keep
   * @param timeout how long in ms
   */
  put(sessions: readonly StoredSession[], timeout: number): Promise<void>

  /**
   * Takes a session out for good, or null
   * @param key name it was kept under
   */
  take(key: string): Promise<Uint8Array | null>
}
