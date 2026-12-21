import { ConsoleLogger, type Logger } from '@netifyjs/netify'

import type { Session } from '../../../dispatch/session/index.ts'
import { ResumeExpiry } from '../expiry/index.ts'
import { ResumeStore } from '../store/index.ts'
import { ResumeToken } from '../token/index.ts'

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

/**
 * Outcome of attempting to resume a detached session
 */
export type ResumeResult<U = unknown> =
  | {
      /**
       * Resumption succeeded
       */
      readonly ok: true

      /**
       * Rotated reconnection token for future disconnects
       */
      readonly token: string

      /**
       * Restored user state, or null
       */
      readonly user: U | null

      /**
       * Buffered outbound frames replayed onto the new session
       */
      readonly replayed: number
    }
  | {
      /**
       * Resumption failed
       */
      readonly ok: false

      /**
       * Reason the token was turned away
       */
      readonly reason: string
    }

/**
 * HMAC-signed reconnection tokens with bounded outbound replay rings
 * @class
 */
export class SessionResume<U = unknown> {
  /**
   * Minimum signing secret byte length
   */
  public static readonly minSecretBytes: number = ResumeToken.minSecretBytes

  /**
   * Default detached session lifetime in milliseconds
   */
  public static readonly defaultTtlMs: number = 30_000

  /**
   * Default replay ring packet cap per session
   */
  public static readonly defaultMaxBufferPackets: number = 64

  /**
   * Default replay ring byte cap per session
   */
  public static readonly defaultMaxBufferBytes: number = 65_536

  /**
   * Default tracked session limit
   */
  public static readonly defaultMaxSessions: number = 10_000

  /**
   * Token signer and constant-time verifier
   */
  private readonly token: ResumeToken

  /**
   * Detached session lifetime in milliseconds
   */
  private readonly ttlMs: number

  /**
   * Maximum buffered frames per session
   */
  private readonly maxBufferPackets: number

  /**
   * Maximum buffered bytes per session
   */
  private readonly maxBufferBytes: number

  /**
   * Maximum tracked sessions, 0 for unlimited
   */
  private readonly maxSessions: number

  /**
   * Active and parked session entry store
   */
  private readonly store: ResumeStore<U>

  /**
   * Whether this resume store has been closed
   */
  private closed: boolean

  /**
   * @param secret signing key bytes
   * @param ttlMs detached session lifetime in milliseconds
   * @param maxBufferPackets maximum buffered frames per session
   * @param maxBufferBytes maximum buffered bytes per session
   * @param maxSessions hard cap on tracked sessions, 0 for unlimited
   * @param onExpire optional callback fired on expiry, or null
   * @param logger hears about failed expiry callbacks
   */
  private constructor(
    secret: Uint8Array,
    ttlMs: number,
    maxBufferPackets: number,
    maxBufferBytes: number,
    maxSessions: number,
    onExpire: ((user: U | null, sessionId: string) => void) | null,
    logger: Logger,
  ) {
    this.token = new ResumeToken(secret)
    this.ttlMs = ttlMs
    this.maxBufferPackets = maxBufferPackets
    this.maxBufferBytes = maxBufferBytes
    this.maxSessions = maxSessions
    this.closed = false
    this.store = new ResumeStore<U>(
      onExpire,
      (session: Session<U>): void => {
        this.detach(session)
      },
      logger,
    )
  }

  /**
   * Creates a session resume manager with signed tokens and replay buffering
   * @param options signing secret, expiry lifetime and buffer caps
   */
  public static of<U = unknown>(
    options: SessionResumeOptions<U>,
  ): SessionResume<U> {
    const reason = SessionResume.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    const secret = ResumeToken.copySecret(options.secret)
    return new SessionResume<U>(
      secret,
      options.ttlMs ?? SessionResume.defaultTtlMs,
      options.maxBufferPackets ?? SessionResume.defaultMaxBufferPackets,
      options.maxBufferBytes ?? SessionResume.defaultMaxBufferBytes,
      options.maxSessions ?? SessionResume.defaultMaxSessions,
      options.onExpire ?? null,
      options.logger ?? new ConsoleLogger(),
    )
  }

  /**
   * Total tracked sessions across active and parked states
   */
  public get size(): number {
    return this.store.size
  }

  /**
   * Detached sessions currently waiting for reconnection
   */
  public get parked(): number {
    return this.store.parked
  }

  /**
   * Tracks a session and returns a signed reconnection token
   * @param session live session to bind
   */
  public issue(session: Session<U>): string {
    if (this.closed) throw new Error('Session resume is closed')
    if (session.address !== null) throw new Error('Session is not resumable')
    if (!session.active) throw new Error('Session is closed')

    const existing = this.store.forSession(session)
    if (existing !== null) {
      existing.nonce = ResumeToken.randomPart()
      return this.token.sign(existing.id, existing.nonce)
    }

    if (this.maxSessions > 0 && this.store.size >= this.maxSessions) {
      this.store.sweep()
      if (this.store.size >= this.maxSessions) {
        throw new RangeError('Too many sessions')
      }
    }

    const id = ResumeToken.randomPart()
    const nonce = ResumeToken.randomPart()
    this.store.attach(id, nonce, session)
    return this.token.sign(id, nonce)
  }

  /**
   * Records an outbound frame in the session replay buffer and returns its sequence number
   * @param session tracked live session
   * @param encodedBytes encoded packet bytes to copy
   */
  public record(session: Session<U>, encodedBytes: Uint8Array): number {
    const entry = this.store.forSession(session)
    if (entry === null) return 0

    return entry.ring.record(
      encodedBytes,
      this.maxBufferPackets,
      this.maxBufferBytes,
    )
  }

  /**
   * Discards buffered outbound frames up to an acknowledged sequence number
   * @param session tracked live session
   * @param seq highest sequence number confirmed by the client
   */
  public ack(session: Session<U>, seq: number): void {
    if (!Number.isFinite(seq) || seq <= 0) return

    const entry = this.store.forSession(session)
    if (entry === null) return

    entry.ring.ack(seq)
  }

  /**
   * Parks a session's user snapshot and replay buffer for later resumption
   * @param session disconnecting session
   */
  public detach(session: Session<U>): void {
    this.store.detach(session, this.ttlMs, this.closed)
  }

  /**
   * Verifies a reconnection token, restores user state, rotates the token and replays missed frames
   * @param token signed reconnection token from the client
   * @param nextSession replacement live session
   * @param lastAckSeq highest sequence number already received by the client
   */
  public resume(
    token: string,
    nextSession: Session<U>,
    lastAckSeq = 0,
  ): ResumeResult<U> {
    if (this.closed) return SessionResume.rejected('Token is invalid')
    if (nextSession.address !== null) {
      return SessionResume.rejected('Session is not resumable')
    }

    const parsed = this.token.verify(token)
    if (parsed === null) return SessionResume.rejected('Token is invalid')

    const entry = this.store.forId(parsed.id)
    if (entry === null) return SessionResume.rejected('Token is invalid')
    if (!ResumeToken.equalStrings(parsed.nonce, entry.nonce)) {
      return SessionResume.rejected('Token is invalid')
    }

    if (entry.session !== null) {
      if (entry.session.active) {
        return SessionResume.rejected('Session is still active')
      }

      this.detach(entry.session)
    }

    if (entry.expiresAt <= performance.now()) {
      this.store.expire(entry)
      return SessionResume.rejected('Token is expired')
    }

    if (!nextSession.active) {
      return SessionResume.rejected('Session is closed')
    }

    if (this.store.hasSession(nextSession)) this.forget(nextSession)

    const nextNonce = ResumeToken.randomPart()
    this.store.rebind(entry, nextSession, nextNonce)

    if (Number.isFinite(lastAckSeq) && lastAckSeq > 0) {
      entry.ring.ack(lastAckSeq)
    }

    const replayed = entry.ring.replay<U>(nextSession)
    const freshToken = this.token.sign(entry.id, nextNonce)
    return SessionResume.accepted<U>(freshToken, entry.user, replayed)
  }

  /**
   * Permanently removes a tracked session, disabling resumption
   * @param session logged-out session to forget
   */
  public forget(session: Session<U>): boolean {
    return this.store.forget(session)
  }

  /**
   * Cancels the expiry timer and clears all tracked sessions
   */
  public close(): void {
    if (this.closed) return

    this.closed = true
    this.store.close()
  }

  /**
   * Builds a successful resumption result
   * @param token rotated reconnection token
   * @param user restored user snapshot, or null
   * @param replayed count of frames replayed
   */
  private static accepted<U>(
    token: string,
    user: U | null,
    replayed: number,
  ): ResumeResult<U> {
    return {
      /**
       * Resumption succeeded
       */
      ok: true,
      /**
       * Rotated reconnection token
       */
      token,
      /**
       * Restored user state, or null
       */
      user,
      /**
       * Count of replayed outbound frames
       */
      replayed,
    }
  }

  /**
   * Builds a failed resumption result
   * @param reason refusal message
   */
  private static rejected(reason: string): ResumeResult<never> {
    return {
      /**
       * Resumption failed
       */
      ok: false,
      /**
       * Refusal message
       */
      reason,
    }
  }

  /**
   * Why resume options cannot be used, or null
   * @param options caller configuration
   */
  private static refusal<U>(options: SessionResumeOptions<U>): string | null {
    if (ResumeToken.secretLength(options.secret) < ResumeToken.minSecretBytes) {
      return 'Secret is too short'
    }

    if (
      options.ttlMs !== undefined &&
      (!Number.isFinite(options.ttlMs) ||
        options.ttlMs <= 0 ||
        options.ttlMs > ResumeExpiry.maxTimeoutMs)
    ) {
      return 'TTL is invalid'
    }

    if (
      options.maxBufferPackets !== undefined &&
      (!Number.isInteger(options.maxBufferPackets) ||
        options.maxBufferPackets < 0)
    ) {
      return 'Max buffer packets is invalid'
    }

    if (
      options.maxBufferBytes !== undefined &&
      (!Number.isInteger(options.maxBufferBytes) || options.maxBufferBytes < 0)
    ) {
      return 'Max buffer bytes is invalid'
    }

    if (
      options.maxSessions !== undefined &&
      (!Number.isInteger(options.maxSessions) || options.maxSessions < 0)
    ) {
      return 'Max sessions is invalid'
    }

    return null
  }
}
