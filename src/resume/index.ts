import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import { RingQueue } from '@netifyjs/netify'

import { PacketCodec } from '../codec/index.ts'
import type { GroupMembership, Session } from '../dispatch/session/index.ts'
import { ReliableCodec } from '../reliable/index.ts'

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
 * One buffered outbound frame waiting for acknowledgement
 */
type BufferedFrame = {
  /**
   * Monotonic sequence number starting at 1
   */
  readonly seq: number

  /**
   * Copied wire bytes for the frame
   */
  readonly bytes: Uint8Array
}

/**
 * Tracked state for an active or parked resumable session
 */
type ResumeEntry<U> = {
  /**
   * Unique opaque session identifier
   */
  readonly id: string

  /**
   * Current rotation nonce bound to the active token
   */
  nonce: string

  /**
   * Currently attached live session, or null
   */
  session: Session<U> | null

  /**
   * Snapshot of the user captured on detach, or null
   */
  user: U | null

  /**
   * Bounded ring queue of unacknowledged outbound frames
   */
  readonly buffer: RingQueue<BufferedFrame>

  /**
   * Total byte length across frames in the replay ring
   */
  bufferedBytes: number

  /**
   * Last sequence number assigned to a recorded frame
   */
  nextSeq: number

  /**
   * Monotonic expiry timestamp in ms, or Infinity while active
   */
  expiresAt: number
}

/**
 * HMAC-signed reconnection tokens with bounded outbound replay rings
 * @class
 */
export class SessionResume<U = unknown> {
  /**
   * Minimum signing secret byte length
   */
  public static readonly minSecretBytes: number = 16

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
   * Maximum signed 32-bit timer delay in milliseconds
   */
  private static readonly maxTimeoutMs: number = 2_147_483_647

  /**
   * Base64url character length of a 16-byte session identifier or nonce
   */
  private static readonly partLength: number = 22

  /**
   * Base64url character length of an HMAC-SHA256 signature
   */
  private static readonly signatureLength: number = 43

  /**
   * Expected index of the first dot separator in a signed token
   */
  private static readonly firstDotIndex: number = SessionResume.partLength

  /**
   * Expected index of the second dot separator in a signed token
   */
  private static readonly secondDotIndex: number =
    SessionResume.partLength * 2 + 1

  /**
   * Expected total character length of a signed token
   */
  private static readonly tokenLength: number =
    SessionResume.partLength * 2 + 2 + SessionResume.signatureLength

  /**
   * Encodes string secrets into UTF-8 bytes
   */
  private static readonly encoder: TextEncoder = new TextEncoder()

  /**
   * Secret key bytes for HMAC-SHA256 signatures
   */
  private readonly secret: Uint8Array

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
   * Optional expiry callback, or null
   */
  private readonly onExpire:
    ((user: U | null, sessionId: string) => void) | null

  /**
   * Active and parked entries indexed by session identifier
   */
  private readonly byId: Map<string, ResumeEntry<U>>

  /**
   * Currently attached entries indexed by live session
   */
  private readonly bySession: Map<Session<U>, ResumeEntry<U>>

  /**
   * Detached entries awaiting reconnection or expiry
   */
  private readonly parkedEntries: Set<ResumeEntry<U>>

  /**
   * Shared disconnect hook detaching live sessions on close
   */
  private readonly membership: GroupMembership

  /**
   * Bound sweeper callback for the shared expiry timer
   */
  private readonly sweepCallback: () => void

  /**
   * Single shared expiry sweeper timer, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * Monotonic deadline the shared timer is armed for
   */
  private nextExpiry: number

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
   */
  private constructor(
    secret: Uint8Array,
    ttlMs: number,
    maxBufferPackets: number,
    maxBufferBytes: number,
    maxSessions: number,
    onExpire: ((user: U | null, sessionId: string) => void) | null,
  ) {
    this.secret = secret
    this.ttlMs = ttlMs
    this.maxBufferPackets = maxBufferPackets
    this.maxBufferBytes = maxBufferBytes
    this.maxSessions = maxSessions
    this.onExpire = onExpire
    this.byId = new Map<string, ResumeEntry<U>>()
    this.bySession = new Map<Session<U>, ResumeEntry<U>>()
    this.parkedEntries = new Set<ResumeEntry<U>>()
    this.membership = {
      /**
       * Parks a session automatically on disconnect
       * @param session closed session
       */
      remove: (session: Session): boolean => {
        const typed = session as Session<U>
        if (!this.bySession.has(typed)) return false

        this.detach(typed)
        return true
      },
    }
    this.sweepCallback = (): void => {
      this.sweepExpired()
    }
    this.timer = null
    this.nextExpiry = Number.POSITIVE_INFINITY
    this.closed = false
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

    const secret =
      typeof options.secret === 'string'
        ? SessionResume.encoder.encode(options.secret)
        : new Uint8Array(options.secret)

    return new SessionResume<U>(
      secret,
      options.ttlMs ?? SessionResume.defaultTtlMs,
      options.maxBufferPackets ?? SessionResume.defaultMaxBufferPackets,
      options.maxBufferBytes ?? SessionResume.defaultMaxBufferBytes,
      options.maxSessions ?? SessionResume.defaultMaxSessions,
      options.onExpire ?? null,
    )
  }

  /**
   * Total tracked sessions across active and parked states
   */
  public get size(): number {
    return this.byId.size
  }

  /**
   * Detached sessions currently waiting for reconnection
   */
  public get parked(): number {
    return this.parkedEntries.size
  }

  /**
   * Tracks a session and returns a signed reconnection token
   * @param session live session to bind
   */
  public issue(session: Session<U>): string {
    if (this.closed) throw new Error('Session resume is closed')
    if (!session.active) throw new Error('Session is closed')

    const existing = this.bySession.get(session)
    if (existing !== undefined) {
      existing.nonce = randomBytes(16).toString('base64url')
      return this.sign(existing.id, existing.nonce)
    }

    if (this.maxSessions > 0 && this.byId.size >= this.maxSessions) {
      this.sweepExpired()
      if (this.byId.size >= this.maxSessions) {
        throw new RangeError('Too many sessions')
      }
    }

    const id = randomBytes(16).toString('base64url')
    const nonce = randomBytes(16).toString('base64url')
    const entry: ResumeEntry<U> = {
      /**
       * Unique opaque session identifier
       */
      id,
      /**
       * Active token nonce
       */
      nonce,
      /**
       * Bound live session
       */
      session,
      /**
       * Snapshot of user state
       */
      user: session.user,
      /**
       * Replay buffer for outbound frames
       */
      buffer: new RingQueue<BufferedFrame>(),
      /**
       * Buffered byte total
       */
      bufferedBytes: 0,
      /**
       * Last assigned sequence number
       */
      nextSeq: 0,
      /**
       * Active sessions do not expire
       */
      expiresAt: Number.POSITIVE_INFINITY,
    }

    this.byId.set(id, entry)
    this.bySession.set(session, entry)
    session.trackGroup(this.membership)
    return this.sign(id, nonce)
  }

  /**
   * Records an outbound frame in the session replay buffer and returns its sequence number
   * @param session tracked live session
   * @param encodedBytes encoded packet bytes to copy
   */
  public record(session: Session<U>, encodedBytes: Uint8Array): number {
    const entry = this.bySession.get(session)
    if (entry === undefined) return 0

    entry.nextSeq += 1
    const seq = entry.nextSeq
    if (this.maxBufferPackets === 0 || this.maxBufferBytes === 0) return seq
    if (encodedBytes.length > this.maxBufferBytes) {
      entry.buffer.clear()
      entry.bufferedBytes = 0
      return seq
    }

    const copy = encodedBytes.slice()
    entry.buffer.push({
      /**
       * Assigned monotonic sequence number
       */
      seq,
      /**
       * Isolated copy of the frame bytes
       */
      bytes: copy,
    })
    entry.bufferedBytes += copy.length

    while (
      entry.buffer.length > this.maxBufferPackets ||
      entry.bufferedBytes > this.maxBufferBytes
    ) {
      const evicted = entry.buffer.shift()
      if (evicted === undefined) break

      entry.bufferedBytes -= evicted.bytes.length
    }

    return seq
  }

  /**
   * Discards buffered outbound frames up to an acknowledged sequence number
   * @param session tracked live session
   * @param seq highest sequence number confirmed by the client
   */
  public ack(session: Session<U>, seq: number): void {
    if (!Number.isFinite(seq) || seq <= 0) return

    const entry = this.bySession.get(session)
    if (entry === undefined) return

    SessionResume.dropAcked(entry, seq)
  }

  /**
   * Parks a session's user snapshot and replay buffer for later resumption
   * @param session disconnecting session
   */
  public detach(session: Session<U>): void {
    const entry = this.bySession.get(session)
    if (entry === undefined) return

    this.bySession.delete(session)
    session.untrackGroup(this.membership)
    entry.user = session.user
    entry.session = null

    if (this.closed) {
      this.byId.delete(entry.id)
      entry.buffer.clear()
      entry.bufferedBytes = 0
      return
    }

    const expiresAt = performance.now() + this.ttlMs
    entry.expiresAt = expiresAt
    this.parkedEntries.add(entry)
    this.armTimer(expiresAt)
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

    const parsed = this.verify(token)
    if (parsed === null) return SessionResume.rejected('Token is invalid')

    const entry = this.byId.get(parsed.id)
    if (entry === undefined) return SessionResume.rejected('Token is invalid')
    if (!SessionResume.equalStrings(parsed.nonce, entry.nonce)) {
      return SessionResume.rejected('Token is invalid')
    }

    if (entry.session !== null) {
      if (entry.session.active) {
        return SessionResume.rejected('Session is still active')
      }

      this.detach(entry.session)
    }

    if (entry.expiresAt <= performance.now()) {
      this.expireEntry(entry)
      return SessionResume.rejected('Token is expired')
    }

    if (!nextSession.active) {
      return SessionResume.rejected('Session is closed')
    }

    if (this.bySession.has(nextSession)) this.forget(nextSession)

    nextSession.user = entry.user
    entry.nonce = randomBytes(16).toString('base64url')
    entry.session = nextSession
    entry.expiresAt = Number.POSITIVE_INFINITY
    this.parkedEntries.delete(entry)
    this.bySession.set(nextSession, entry)
    nextSession.trackGroup(this.membership)
    if (this.parkedEntries.size === 0) this.clearTimer()

    if (Number.isFinite(lastAckSeq) && lastAckSeq > 0) {
      SessionResume.dropAcked(entry, lastAckSeq)
    }

    const replayed = SessionResume.replayFrames<U>(nextSession, entry.buffer)

    const freshToken = this.sign(entry.id, entry.nonce)
    return SessionResume.accepted<U>(freshToken, entry.user, replayed)
  }

  /**
   * Permanently removes a tracked session, disabling resumption
   * @param session logged-out session to forget
   */
  public forget(session: Session<U>): boolean {
    const entry = this.bySession.get(session)
    if (entry === undefined) return false

    this.bySession.delete(session)
    this.byId.delete(entry.id)
    this.parkedEntries.delete(entry)
    session.untrackGroup(this.membership)
    entry.session = null
    entry.buffer.clear()
    entry.bufferedBytes = 0
    if (this.parkedEntries.size === 0) this.clearTimer()

    return true
  }

  /**
   * Cancels the expiry timer and clears all tracked sessions
   */
  public close(): void {
    if (this.closed) return

    this.closed = true
    this.clearTimer()

    for (const session of this.bySession.keys()) {
      session.untrackGroup(this.membership)
    }

    for (const entry of this.byId.values()) {
      entry.session = null
      entry.buffer.clear()
      entry.bufferedBytes = 0
    }

    this.bySession.clear()
    this.byId.clear()
    this.parkedEntries.clear()
  }

  /**
   * Signs a session identifier and nonce into a compact token
   * @param id session identifier
   * @param nonce active rotation nonce
   */
  private sign(id: string, nonce: string): string {
    const payload = `${id}.${nonce}`
    const signature = createHmac('sha256', this.secret)
      .update(payload)
      .digest('base64url')
    return `${payload}.${signature}`
  }

  /**
   * Parses and verifies a signed token in constant time, or null
   * @param token candidate token string
   */
  private verify(
    token: string,
  ): { readonly id: string; readonly nonce: string } | null {
    if (token.length !== SessionResume.tokenLength) return null

    const firstDot = token.indexOf('.')
    if (firstDot !== SessionResume.firstDotIndex) return null

    const secondDot = token.indexOf('.', firstDot + 1)
    if (secondDot !== SessionResume.secondDotIndex) return null
    if (token.includes('.', secondDot + 1)) return null

    const id = token.slice(0, firstDot)
    const nonce = token.slice(firstDot + 1, secondDot)
    const signature = token.slice(secondDot + 1)
    const expected = createHmac('sha256', this.secret)
      .update(token.slice(0, secondDot))
      .digest()
    const provided = Buffer.from(signature, 'base64url')
    if (
      provided.length !== expected.length ||
      provided.toString('base64url') !== signature ||
      !timingSafeEqual(provided, expected)
    ) {
      return null
    }

    return {
      /**
       * Verified session identifier
       */
      id,
      /**
       * Verified rotation nonce
       */
      nonce,
    }
  }

  /**
   * Removes an expired parked entry and invokes the expiry hook
   * @param entry expired parked entry
   */
  private expireEntry(entry: ResumeEntry<U>): void {
    this.parkedEntries.delete(entry)
    this.byId.delete(entry.id)
    entry.buffer.clear()
    entry.bufferedBytes = 0
    if (this.parkedEntries.size === 0) this.clearTimer()

    this.notifyExpire(entry)
  }

  /**
   * Calls the expiry hook and ignores errors
   * @param entry expired parked entry
   */
  private notifyExpire(entry: ResumeEntry<U>): void {
    if (this.onExpire === null) return

    try {
      this.onExpire(entry.user, entry.id)
    } catch {
      return
    }
  }

  /**
   * Arms or pulls forward the shared expiry sweeper timer
   * @param deadline monotonic timestamp in milliseconds
   */
  private armTimer(deadline: number): void {
    if (this.timer !== null && deadline >= this.nextExpiry) return

    if (this.timer !== null) clearTimeout(this.timer)

    this.nextExpiry = deadline
    const delay = Math.min(
      SessionResume.maxTimeoutMs,
      Math.max(0, Math.ceil(deadline - performance.now())),
    )
    const timer = setTimeout(this.sweepCallback, delay)
    timer.unref()
    this.timer = timer
  }

  /**
   * Cancels the shared expiry sweeper timer
   */
  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }

    this.nextExpiry = Number.POSITIVE_INFINITY
  }

  /**
   * Evicts expired parked entries and reschedules the shared timer
   */
  private sweepExpired(): void {
    this.timer = null
    this.nextExpiry = Number.POSITIVE_INFINITY

    if (this.closed || this.parkedEntries.size === 0) return

    const now = performance.now()
    let earliest = Number.POSITIVE_INFINITY
    let expired: ResumeEntry<U>[] | null = null

    for (const entry of this.parkedEntries) {
      if (entry.expiresAt <= now) {
        this.parkedEntries.delete(entry)
        this.byId.delete(entry.id)
        entry.buffer.clear()
        entry.bufferedBytes = 0
        if (expired === null) expired = [entry]
        else expired.push(entry)
      } else {
        earliest = entry.expiresAt
        break
      }
    }

    if (earliest < Number.POSITIVE_INFINITY) {
      this.armTimer(Math.max(earliest, now + 1))
    }

    if (expired !== null && this.onExpire !== null) {
      for (const entry of expired) {
        this.notifyExpire(entry)
      }
    }
  }

  /**
   * Drops frames from the head of a replay ring up to an acknowledged sequence
   * @param entry tracked session record
   * @param seq highest acknowledged sequence number
   */
  private static dropAcked<U>(entry: ResumeEntry<U>, seq: number): void {
    while (entry.buffer.length > 0) {
      const head = entry.buffer.peek()
      if (head === undefined || head.seq > seq) break

      entry.buffer.shift()
      entry.bufferedBytes -= head.bytes.length
    }
  }

  /**
   * Replays buffered outbound frames onto a resumed session and returns the delivered count
   * @param session target live session
   * @param buffer queued unacknowledged frames
   */
  private static replayFrames<U>(
    session: Session<U>,
    buffer: RingQueue<BufferedFrame>,
  ): number {
    const total = buffer.length
    if (total === 0) return 0

    const peer = session.peer
    const codec = peer === null ? PacketCodec.on(session.channel) : null
    const streamBatch = peer === null && codec?.framed() !== true && total > 1
    let replayed = 0

    if (streamBatch) {
      const direct = codec !== null && session.directOutbound === codec
      for (let index = 0; index < total; index++) {
        if (!session.active) break

        const frame = buffer.at(index)
        if (frame === undefined) continue

        if (direct) session.channel.queueOutbound(frame.bytes)
        else session.channel.write(frame.bytes)

        replayed += 1
      }

      if (replayed > 0 && session.active) {
        if (direct) session.channel.flushDirect()
        else session.channel.flush()
      }

      return replayed
    }

    for (let index = 0; index < total; index++) {
      if (!session.active) break

      const frame = buffer.at(index)
      if (frame === undefined) continue

      if (!SessionResume.deliverBytes(session, frame.bytes)) break

      replayed += 1
    }

    return replayed
  }

  /**
   * Delivers pre-encoded wire bytes onto a stream, WebSocket or reliable UDP session
   * @param session target live session
   * @param bytes pre-encoded frame bytes
   */
  private static deliverBytes<U>(
    session: Session<U>,
    bytes: Uint8Array,
  ): boolean {
    if (!session.active) return false

    const peer = session.peer
    if (peer !== null) {
      const reliable = ReliableCodec.on(session.channel)
      if (reliable === null) return false

      let lane = reliable.defaultLane
      if (reliable.hasLanes && session.protocol !== null) {
        const type = session.protocol.packetType(bytes)
        if (type !== null) lane = reliable.laneForType(type)
      }

      peer.send(lane, bytes)
      return true
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      if (session.directOutbound === codec) {
        const raw = codec.rawFrame(bytes)
        if (raw !== null) {
          session.channel.queueOutbound(raw)
          session.channel.flushDirect()
          return true
        }
      }

      session.channel.writeAndFlush(codec.frame(bytes))
      return true
    }

    if (codec !== null && session.directOutbound === codec) {
      session.channel.send(bytes)
      return true
    }

    session.channel.writeAndFlush(bytes)
    return true
  }

  /**
   * Compares two UTF-8 strings in constant time
   * @param left first string
   * @param right second string
   */
  private static equalStrings(left: string, right: string): boolean {
    const leftBytes = Buffer.from(left, 'utf8')
    const rightBytes = Buffer.from(right, 'utf8')
    if (leftBytes.length !== rightBytes.length) return false

    return timingSafeEqual(leftBytes, rightBytes)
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
    const secretLength =
      typeof options.secret === 'string'
        ? Buffer.byteLength(options.secret)
        : options.secret.length
    if (secretLength < SessionResume.minSecretBytes) {
      return 'Secret is too short'
    }

    if (
      options.ttlMs !== undefined &&
      (!Number.isFinite(options.ttlMs) ||
        options.ttlMs <= 0 ||
        options.ttlMs > SessionResume.maxTimeoutMs)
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
