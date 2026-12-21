import { expect, test } from 'bun:test'
import {
  EmbeddedChannel,
  OutboundHandlerAdapter,
  TextWebSocketFrame,
  type HandlerContext,
} from '@netifyjs/netify'

import {
  Field,
  JsonProtocol,
  Packet,
  Session,
  SessionResume,
  type ResumeResult,
  type SessionLink,
} from '../../../src/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * Simple packet used for outbound replay verification
 * @class
 */
class EventPacket extends Packet.of({
  /**
   * Event payload text
   */
  text: Field.string({
    /**
     * Maximum text length
     */
    max: 64,
  }),
}) {}

/**
 * Captures outbound WebSocket frames written through a pipeline
 * @class
 */
class FrameCapture extends OutboundHandlerAdapter {
  /**
   * Captured outbound frames in order
   */
  public readonly frames: unknown[]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.frames = []
  }

  /**
   * Records an outbound message
   * @param context pipeline context
   * @param message outbound frame
   */
  public override write(context: HandlerContext, message: unknown): void {
    this.frames.push(message)
    context.write(message)
  }
}

/**
 * Encodes an EventPacket with a JSON protocol
 * @param protocol wire protocol
 * @param text message body
 */
const encodeEvent = (protocol: JsonProtocol, text: string): Uint8Array => {
  const bytes = protocol.encode(EventPacket.of({ text }))
  if (bytes === null) throw new Error('Encoding failed')

  return bytes
}

test('issues tokens, replays unacked frames in order and rotates tokens against replay', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<EventPacket>('event', EventPacket)
  const resume = SessionResume.of<string>({
    /**
     * Signing secret
     */
    secret: '0123456789abcdef-secret-key',
    /**
     * Resumption window
     */
    ttlMs: 5_000,
  })

  try {
    const firstChannel = EmbeddedChannel.of(protocol.codec())
    const first = Session.of<string>(firstChannel)
    first.user = 'player-42'

    const token1 = resume.issue(first)
    expect<number>(resume.size).toBe(1)
    expect<number>(resume.parked).toBe(0)

    const seq1 = resume.record(first, encodeEvent(protocol, 'one'))
    const seq2 = resume.record(first, encodeEvent(protocol, 'two'))
    const seq3 = resume.record(first, encodeEvent(protocol, 'three'))
    expect<number[]>([seq1, seq2, seq3]).toEqual([1, 2, 3])

    resume.ack(first, 1)

    const hijackChannel = EmbeddedChannel.of(protocol.codec())
    const hijack = Session.of<string>(hijackChannel)
    const activeResult = resume.resume(token1, hijack, 0)
    expect<boolean>(activeResult.ok).toBe(false)
    if (!activeResult.ok) {
      expect<string>(activeResult.reason).toBe('Session is still active')
    }

    await first.close()
    expect<number>(resume.parked).toBe(1)

    const secondChannel = EmbeddedChannel.of(protocol.codec())
    const second = Session.of<string>(secondChannel)
    const resumed = resume.resume(token1, second, 1)
    expect<boolean>(resumed.ok).toBe(true)
    if (!resumed.ok) throw new Error('Expected resumption to succeed')

    expect<string | null>(resumed.user).toBe('player-42')
    expect<string | null>(second.user).toBe('player-42')
    expect<number>(resumed.replayed).toBe(2)
    expect<string>(resumed.token).not.toBe(token1)
    expect<number>(resume.parked).toBe(0)

    const decoder = new TextDecoder()
    const chunks: string[] = []
    for (
      let chunk = secondChannel.readOutbound();
      chunk !== null;
      chunk = secondChannel.readOutbound()
    ) {
      chunks.push(decoder.decode(chunk))
    }

    expect<string>(chunks.join('')).toBe(
      '{"type":"event","text":"two"}\n{"type":"event","text":"three"}\n',
    )

    const thirdChannel = EmbeddedChannel.of(protocol.codec())
    const third = Session.of<string>(thirdChannel)
    const replayAttempt = resume.resume(token1, third, 0)
    expect<boolean>(replayAttempt.ok).toBe(false)
    if (!replayAttempt.ok) {
      expect<string>(replayAttempt.reason).toBe('Token is invalid')
    }

    resume.detach(second)
    expect<number>(resume.parked).toBe(1)

    const wsCapture = new FrameCapture()
    const wsChannel = EmbeddedChannel.of(wsCapture, protocol.websocket())
    const wsSession = Session.of<string>(wsChannel)
    const wsResumed = resume.resume(resumed.token, wsSession, 2)
    expect<boolean>(wsResumed.ok).toBe(true)
    if (!wsResumed.ok) throw new Error('Expected WebSocket resume to succeed')

    expect<number>(wsResumed.replayed).toBe(1)
    const frame = wsCapture.frames[0]
    expect<boolean>(frame instanceof TextWebSocketFrame).toBe(true)
    if (frame instanceof TextWebSocketFrame) {
      expect<string | null>(frame.rawText).toBe(
        '{"type":"event","text":"three"}',
      )
    }
  } finally {
    resume.close()
  }
})

test('rejects tampered tokens, expires parked sessions and enforces buffer and session caps', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<EventPacket>('event', EventPacket)
  const expired: { readonly user: string | null; readonly id: string }[] = []

  expect<() => SessionResume<string>>(() =>
    SessionResume.of<string>({
      /**
       * Secret shorter than 16 bytes
       */
      secret: 'too-short',
    }),
  ).toThrow(RangeError)

  const resume = SessionResume.of<string>({
    /**
     * Signing secret bytes
     */
    secret: new Uint8Array(32).fill(7),
    /**
     * Short TTL for expiry check
     */
    ttlMs: 40,
    /**
     * Maximum buffered packets
     */
    maxBufferPackets: 3,
    /**
     * Maximum buffered bytes
     */
    maxBufferBytes: 64,
    /**
     * Maximum tracked sessions
     */
    maxSessions: 2,
    /**
     * Records expired session details
     * @param user saved user snapshot
     * @param sessionId expired session identifier
     */
    onExpire: (user: string | null, sessionId: string): void => {
      expired.push({ user, id: sessionId })
    },
  })

  try {
    const channelA = EmbeddedChannel.of(protocol.codec())
    const channelB = EmbeddedChannel.of(protocol.codec())
    const channelC = EmbeddedChannel.of(protocol.codec())
    const sessionA = Session.of<string>(channelA)
    const sessionB = Session.of<string>(channelB)
    const sessionC = Session.of<string>(channelC)
    sessionA.user = 'alice'
    sessionB.user = 'bob'

    const tokenA = resume.issue(sessionA)
    const tokenB = resume.issue(sessionB)
    expect<() => string>(() => resume.issue(sessionC)).toThrow(RangeError)

    const parts = tokenA.split('.')
    const tampered = `${parts[0] ?? ''}.${parts[1] ?? ''}.${(parts[2] ?? '').slice(0, -2)}AA`
    const badHmac: ResumeResult<string> = resume.resume(tampered, sessionC)
    expect<boolean>(badHmac.ok).toBe(false)
    const malformed: ResumeResult<string> = resume.resume(
      'not-a-token',
      sessionC,
    )
    expect<boolean>(malformed.ok).toBe(false)

    const payload = encodeEvent(protocol, '1234567890')
    resume.record(sessionA, payload)
    resume.record(sessionA, payload)
    resume.record(sessionA, payload)
    resume.record(sessionA, payload)
    expect<number>(resume.record(sessionC, payload)).toBe(0)

    resume.detach(sessionA)
    const replacementChannel = EmbeddedChannel.of(protocol.codec())
    const replacement = Session.of<string>(replacementChannel)
    const replayed = resume.resume(tokenA, replacement, 0)
    expect<boolean>(replayed.ok).toBe(true)
    if (replayed.ok) {
      expect<number>(replayed.replayed).toBe(1)
    }

    expect<boolean>(resume.forget(replacement)).toBe(true)
    expect<boolean>(resume.forget(replacement)).toBe(false)

    resume.detach(sessionB)
    expect<number>(resume.parked).toBe(1)

    await Bun.sleep(75)
    expect<number>(resume.parked).toBe(0)
    expect<number>(resume.size).toBe(0)
    expect<number>(expired.length).toBe(1)
    expect<string | null>(expired[0]?.user ?? null).toBe('bob')

    const lateChannel = EmbeddedChannel.of(protocol.codec())
    const lateResult = resume.resume(tokenB, Session.of<string>(lateChannel))
    expect<boolean>(lateResult.ok).toBe(false)
  } finally {
    resume.close()
    expect<number>(resume.size).toBe(0)
    expect<number>(resume.parked).toBe(0)
  }
})

/**
 * Counts outbound writes and flushes, optionally closing the channel mid-batch
 * @class
 */
class StreamInspector extends OutboundHandlerAdapter {
  /**
   * Outbound messages observed in write order
   */
  public readonly writes: unknown[]

  /**
   * Number of flush calls observed
   */
  public flushes: number

  /**
   * Optional write count after which the channel closes
   */
  private readonly closeAfter: number

  /**
   * @param closeAfter write count that triggers channel close, 0 to stay open
   */
  public constructor(closeAfter = 0) {
    super()

    this.writes = []
    this.flushes = 0
    this.closeAfter = closeAfter
  }

  /**
   * Records an outbound message and optionally closes the channel
   * @param context pipeline context
   * @param message outbound chunk
   */
  public override write(context: HandlerContext, message: unknown): void {
    this.writes.push(message)
    context.write(message)
    if (this.closeAfter > 0 && this.writes.length >= this.closeAfter) {
      void context.channel.close()
    }
  }

  /**
   * Counts pipeline flushes
   * @param context pipeline context
   */
  public override flush(context: HandlerContext): void {
    this.flushes += 1
    context.flush()
  }
}

test('enforces timer cap, token length bounds, active issue guard, pipeline batching, oversized record and expiry isolation', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<EventPacket>('event', EventPacket)

  expect<() => SessionResume<string>>(() =>
    SessionResume.of<string>({
      /**
       * Signing secret
       */
      secret: '0123456789abcdef-secret-key',
      /**
       * Exceeds signed 32-bit timer cap
       */
      ttlMs: 2_147_483_648,
    }),
  ).toThrow(RangeError)

  const maxTtl = SessionResume.of<string>({
    /**
     * Signing secret
     */
    secret: '0123456789abcdef-secret-key',
    /**
     * Maximum valid 32-bit timer delay
     */
    ttlMs: 2_147_483_647,
  })
  maxTtl.close()

  const expiredUsers: (string | null)[] = []
  const notes = new Notes()
  const resume = SessionResume.of<string>({
    /**
     * Signing secret
     */
    secret: '0123456789abcdef-secret-key',
    /**
     * Short TTL for expiry sweep
     */
    ttlMs: 30,
    /**
     * Tight byte cap to exercise oversized record handling
     */
    maxBufferBytes: 120,
    /**
     * Throws after recording each expired user
     * @param user expired user snapshot
     */
    onExpire: (user: string | null): void => {
      expiredUsers.push(user)
      throw new Error('Callback exploded')
    },
    /**
     * Keeps the failures
     */
    logger: notes,
  })

  try {
    const closedChannel = EmbeddedChannel.of(protocol.codec())
    const closedSession = Session.of<string>(closedChannel)
    await closedSession.close()
    expect<() => string>(() => resume.issue(closedSession)).toThrow(
      'Session is closed',
    )

    const liveChannel = EmbeddedChannel.of(protocol.codec())
    const live = Session.of<string>(liveChannel)
    const oversizedToken = `${'a'.repeat(50_000)}.${'b'.repeat(50_000)}.${'c'.repeat(50_000)}`
    expect<boolean>(resume.resume(oversizedToken, live).ok).toBe(false)

    const sourceChannel = EmbeddedChannel.of(protocol.codec())
    const source = Session.of<string>(sourceChannel)
    source.user = 'stream-user'
    const token = resume.issue(source)
    resume.record(source, encodeEvent(protocol, 'a'))
    resume.record(source, encodeEvent(protocol, 'b'))
    resume.record(source, encodeEvent(protocol, 'c'))
    resume.detach(source)

    const inspector = new StreamInspector()
    const targetChannel = EmbeddedChannel.of(inspector, protocol.codec())
    const target = Session.of<string>(targetChannel)
    const batched = resume.resume(token, target, 0)
    expect<boolean>(batched.ok).toBe(true)
    if (!batched.ok) throw new Error('Expected batched resume to succeed')

    expect<number>(batched.replayed).toBe(3)
    expect<number>(inspector.writes.length).toBe(3)
    expect<number>(inspector.flushes).toBe(1)

    resume.detach(target)
    const closingInspector = new StreamInspector(1)
    const closingChannel = EmbeddedChannel.of(
      closingInspector,
      protocol.codec(),
    )
    const closingSession = Session.of<string>(closingChannel)
    const partial = resume.resume(batched.token, closingSession, 0)
    expect<boolean>(partial.ok).toBe(true)
    if (!partial.ok) throw new Error('Expected partial resume to succeed')

    expect<number>(partial.replayed).toBe(1)
    expect<number>(closingInspector.writes.length).toBe(1)

    const oversizedSource = Session.of<string>(
      EmbeddedChannel.of(protocol.codec()),
    )
    const oversizedTokenOk = resume.issue(oversizedSource)
    expect<number>(
      resume.record(oversizedSource, encodeEvent(protocol, 'ok')),
    ).toBe(1)
    expect<number>(
      resume.record(oversizedSource, new Uint8Array(200).fill(65)),
    ).toBe(2)
    resume.detach(oversizedSource)

    const cleanTarget = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
    const afterOversized = resume.resume(oversizedTokenOk, cleanTarget, 0)
    expect<boolean>(afterOversized.ok).toBe(true)
    if (afterOversized.ok) {
      expect<number>(afterOversized.replayed).toBe(0)
    }

    const firstExpiring = Session.of<string>(
      EmbeddedChannel.of(protocol.codec()),
    )
    const secondExpiring = Session.of<string>(
      EmbeddedChannel.of(protocol.codec()),
    )
    firstExpiring.user = 'first-expired'
    secondExpiring.user = 'second-expired'
    resume.issue(firstExpiring)
    resume.issue(secondExpiring)
    resume.detach(firstExpiring)
    resume.detach(secondExpiring)

    await Bun.sleep(60)
    expect<number>(resume.parked).toBe(0)
    expect<boolean>(expiredUsers.includes('first-expired')).toBe(true)
    expect<boolean>(expiredUsers.includes('second-expired')).toBe(true)
    expect<string[]>(notes.warnings).toContain(
      'Expiry callback failed: Callback exploded',
    )
  } finally {
    resume.close()
  }
})

test('rejects plain UDP senders and batch-flushes framed WebSocket replays', (): void => {
  const protocol = JsonProtocol.of().add<EventPacket>('event', EventPacket)
  const resume = SessionResume.of<string>({
    /**
     * Signing secret
     */
    secret: '0123456789abcdef-udp-ws-key',
    /**
     * Resumption window
     */
    ttlMs: 5_000,
  })

  try {
    const udpChannel = EmbeddedChannel.of()
    const noopLink: SessionLink = {
      /**
       * Ignores outbound packets
       */
      deliver: (): void => undefined,
    }
    const udpSession = Session.sender<string>(
      udpChannel,
      {
        /**
         * Loopback host
         */
        hostname: '127.0.0.1',
        /**
         * Ephemeral port
         */
        port: 4124,
      },
      noopLink,
      protocol,
    )

    expect<() => string>((): string => resume.issue(udpSession)).toThrow(
      'Session is not resumable',
    )

    const source = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
    const token = resume.issue(source)
    resume.record(source, encodeEvent(protocol, 'ws-1'))
    resume.record(source, encodeEvent(protocol, 'ws-2'))
    resume.record(source, encodeEvent(protocol, 'ws-3'))
    resume.detach(source)

    const udpAttempt = resume.resume(token, udpSession, 0)
    expect<boolean>(udpAttempt.ok).toBe(false)
    if (!udpAttempt.ok) {
      expect<string>(udpAttempt.reason).toBe('Session is not resumable')
    }

    expect<number>(resume.parked).toBe(1)

    const inspector = new StreamInspector()
    const wsChannel = EmbeddedChannel.of(inspector, protocol.websocket())
    const wsSession = Session.of<string>(wsChannel)
    const resumed = resume.resume(token, wsSession, 0)
    expect<boolean>(resumed.ok).toBe(true)
    if (!resumed.ok) throw new Error('Expected WebSocket resume to succeed')

    expect<number>(resumed.replayed).toBe(3)
    expect<number>(inspector.writes.length).toBe(3)
    expect<number>(inspector.flushes).toBe(1)
  } finally {
    resume.close()
  }
})
