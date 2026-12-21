import type { Logger } from '@netifyjs/netify'

/**
 * Settings for signed session resumption and outbound replay buffering
 */
export type SessionResumeOptions<U = unknown> = {
  /**
   * HMAC signing key, at least 16 bytes
   */
  readonly secret: string | Uint8Array

  /**
   * Milliseconds a detached session remains resumable, 30000 by default
   */
  readonly ttlMs?: number

  /**
   * Maximum buffered outbound frames per session, 64 by default
   */
  readonly maxBufferPackets?: number

  /**
   * Maximum buffered outbound bytes per session, 65536 by default
   */
  readonly maxBufferBytes?: number

  /**
   * Hard cap on tracked sessions, 10000 by default, 0 for unlimited
   */
  readonly maxSessions?: number

  /**
   * Callback invoked as a parked session expires
   * @param user saved user snapshot, or null
   * @param sessionId identifier of the expired session
   */
  readonly onExpire?: (user: U | null, sessionId: string) => void

  /**
   * Hears about failed expiry callbacks, the console by default
   */
  readonly logger?: Logger
}
