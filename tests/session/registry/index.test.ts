import { expect, test } from 'bun:test'
import {
  EmbeddedChannel,
  OutboundHandlerAdapter,
  SendQueueFullError,
  ShardLink,
  TextWebSocketFrame,
  type HandlerContext,
  type ReliablePeer,
} from '@netifyjs/netify'

import {
  Field,
  JsonProtocol,
  Packet,
  Session,
  SessionRegistry,
  type SessionLink,
} from '../../../src/index.ts'
import { RegistryFrame } from '../../../src/session/registry/frame/index.ts'
import { LocalSessions } from '../../../src/session/registry/local/index.ts'
import type { Presence } from '../../../src/session/registry/presence/index.ts'
import { RemotePresence } from '../../../src/session/registry/remote/index.ts'
import { RegistrySync } from '../../../src/session/registry/sync/index.ts'
import { ShardSync } from '../../../src/shards/index.ts'
import { TestPorts } from '../../fixtures/ports/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * Direct message delivered through SessionRegistry
 * @class
 */
class Whisper extends Packet.of({
  /**
   * Message text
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
 * Waits for an embedded channel to emit its next outbound chunk
 * @param channel embedded channel to poll
 * @param timeoutMs maximum wait in milliseconds
 */
const readNext = async (
  channel: EmbeddedChannel,
  timeoutMs = 1500,
): Promise<Uint8Array> => {
  const deadline = performance.now() + timeoutMs
  while (performance.now() < deadline) {
    const chunk = channel.readOutbound()
    if (chunk !== null) return chunk

    await Bun.sleep(10)
  }

  throw new Error('Condition timed out')
}

/**
 * Polls a predicate for a true result before the deadline
 * @param check condition to wait for
 * @param timeoutMs maximum wait in milliseconds
 */
const waitFor = async (
  check: () => boolean,
  timeoutMs = 1500,
): Promise<void> => {
  const deadline = performance.now() + timeoutMs
  while (performance.now() < deadline) {
    if (check()) return

    await Bun.sleep(10)
  }

  throw new Error('Condition timed out')
}

test('tracks local sessions, cleans up on disconnect and evicts or rejects duplicates', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Whisper>('whisper', Whisper)
  const evicted: string[] = []
  const registry = SessionRegistry.of<string>({
    /**
     * Records displaced user ids
     * @param _session closed session
     * @param id displaced user id
     */
    onEvict: (_session: Session<string>, id: string): void => {
      evicted.push(id)
    },
    /**
     * Cap total local sessions
     */
    maxSessions: 2,
    /**
     * Cap user id length
     */
    maxIdLength: 16,
  })

  try {
    const channel1 = EmbeddedChannel.of(protocol.codec())
    const channel2 = EmbeddedChannel.of(protocol.codec())
    const channel3 = EmbeddedChannel.of(protocol.codec())
    const channel4 = EmbeddedChannel.of(protocol.codec())

    const session1 = Session.of<string>(channel1)
    const session2 = Session.of<string>(channel2)
    const session3 = Session.of<string>(channel3)
    const session4 = Session.of<string>(channel4)

    expect<boolean>(registry.register('', session1)).toBe(false)
    expect<boolean>(registry.register('x'.repeat(17), session1)).toBe(false)
    expect<boolean>(registry.register('ellie', session1)).toBe(true)
    expect<boolean>(registry.register('tom', session2)).toBe(true)
    expect<boolean>(registry.register('natalie', session3)).toBe(false)

    expect<number>(registry.size).toBe(2)
    expect<number>(registry.totalOnline).toBe(2)
    expect<Session<string> | null>(registry.get('ellie')).toBe(session1)
    expect<string | null>(registry.idOf(session1)).toBe('ellie')
    expect<boolean>(registry.isOnline('ellie')).toBe(true)
    expect<number | null>(registry.ownerOf('ellie')).toBe(0)
    expect<number | null>(registry.ownerOf('nobody')).toBeNull()

    expect<boolean>(registry.sendTo('ellie', Whisper.of({ text: 'hi' }))).toBe(
      true,
    )
    expect<boolean>(
      registry.sendTo('nobody', Whisper.of({ text: 'miss' })),
    ).toBe(false)
    expect<string>(
      new TextDecoder().decode(channel1.readOutbound() ?? new Uint8Array()),
    ).toBe('{"type":"whisper","text":"hi"}\n')

    expect<boolean>(registry.register('ellie', session4)).toBe(true)
    expect<Session<string> | null>(registry.get('ellie')).toBe(session4)
    expect<string[]>(evicted).toEqual(['ellie'])
    expect<boolean>(session1.active).toBe(false)

    await session2.close()
    expect<boolean>(registry.isOnline('tom')).toBe(false)
    expect<number>(registry.size).toBe(1)

    expect<boolean>(registry.unregister('ellie', session1)).toBe(false)
    expect<boolean>(registry.unregister('ellie', session4)).toBe(true)
    expect<number>(registry.size).toBe(0)

    const strict = SessionRegistry.of<string>({
      /**
       * Refuse duplicate logins instead of evicting
       */
      evictDuplicates: false,
    })
    const strictFirst = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
    const strictSecond = Session.of<string>(
      EmbeddedChannel.of(protocol.codec()),
    )
    expect<boolean>(strict.register('duo', strictFirst)).toBe(true)
    expect<boolean>(strict.register('duo', strictSecond)).toBe(false)
    expect<boolean>(strictFirst.active).toBe(true)
    await strict.close()
  } finally {
    await registry.close()
  }
})

test('syncs presence, relays direct sends, evicts cross-shard duplicates and kicks over ShardLink', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Whisper>('whisper', Whisper)
  const base = await new TestPorts().take()
  const peers = [
    {
      /**
       * Shard 0 host
       */
      hostname: '127.0.0.1',
      /**
       * Shard 0 port
       */
      port: base,
    },
    {
      /**
       * Shard 1 host
       */
      hostname: '127.0.0.1',
      /**
       * Shard 1 port
       */
      port: base + 1,
    },
  ] as const

  const link0 = await ShardLink.open({
    /**
     * Shard 0 id
     */
    id: 0,
    /**
     * Cluster peer endpoints
     */
    peers,
  })
  const link1 = await ShardLink.open({
    /**
     * Shard 1 id
     */
    id: 1,
    /**
     * Cluster peer endpoints
     */
    peers,
  })

  expect<() => SessionRegistry<string>>(() =>
    SessionRegistry.of<string>({
      /**
       * Missing required protocol
       */
      link: link0,
    }),
  ).toThrow(RangeError)

  const evicted0: string[] = []
  const evicted1: string[] = []
  const registry0 = SessionRegistry.of<string>({
    /**
     * Shared wire protocol
     */
    protocol,
    /**
     * Shard 0 link
     */
    link: link0,
    /**
     * Records evictions on shard 0
     * @param _session displaced session
     * @param id user id
     */
    onEvict: (_session: Session<string>, id: string): void => {
      evicted0.push(id)
    },
  })
  const registry1 = SessionRegistry.of<string>({
    /**
     * Shared wire protocol
     */
    protocol,
    /**
     * Shard 1 link
     */
    link: link1,
    /**
     * Records evictions on shard 1
     * @param _session displaced session
     * @param id user id
     */
    onEvict: (_session: Session<string>, id: string): void => {
      evicted1.push(id)
    },
  })

  try {
    const ellieChannel0 = EmbeddedChannel.of(protocol.codec())
    const wsCapture = new FrameCapture()
    const tomChannel1 = EmbeddedChannel.of(wsCapture, protocol.websocket())
    const hollyChannel1 = EmbeddedChannel.of(protocol.codec())

    const ellie0 = Session.of<string>(ellieChannel0)
    const tom1 = Session.of<string>(tomChannel1)
    const holly1 = Session.of<string>(hollyChannel1)

    expect<boolean>(registry0.register('ellie', ellie0)).toBe(true)
    expect<boolean>(registry1.register('tom', tom1)).toBe(true)
    expect<boolean>(registry1.register('holly', holly1)).toBe(true)

    await waitFor(
      (): boolean =>
        registry0.isOnline('tom') &&
        registry0.isOnline('holly') &&
        registry1.isOnline('ellie'),
    )

    expect<number | null>(registry0.ownerOf('ellie')).toBe(0)
    expect<number | null>(registry0.ownerOf('tom')).toBe(1)
    expect<number | null>(registry1.ownerOf('ellie')).toBe(0)
    expect<number>(registry0.size).toBe(1)
    expect<number>(registry0.totalOnline).toBe(3)
    expect<number>(registry1.totalOnline).toBe(3)

    expect<boolean>(
      registry0.sendTo('holly', Whisper.of({ text: 'from-shard-0' })),
    ).toBe(true)
    const hollyBytes = await readNext(hollyChannel1)
    expect<string>(new TextDecoder().decode(hollyBytes)).toBe(
      '{"type":"whisper","text":"from-shard-0"}\n',
    )

    expect<boolean>(
      registry0.sendTo('tom', Whisper.of({ text: 'to-ws' })),
    ).toBe(true)
    await waitFor((): boolean => wsCapture.frames.length > 0)
    const frame = wsCapture.frames[0]
    expect<boolean>(frame instanceof TextWebSocketFrame).toBe(true)
    if (frame instanceof TextWebSocketFrame) {
      expect<string | null>(frame.rawText).toBe(
        '{"type":"whisper","text":"to-ws"}',
      )
    }

    const ellieChannel1 = EmbeddedChannel.of(protocol.codec())
    const ellie1 = Session.of<string>(ellieChannel1)
    expect<boolean>(registry1.register('ellie', ellie1)).toBe(true)

    await waitFor(
      (): boolean => !ellie0.active && registry0.ownerOf('ellie') === 1,
    )
    expect<string[]>(evicted0).toEqual(['ellie'])
    expect<Session<string> | null>(registry0.get('ellie')).toBeNull()
    expect<Session<string> | null>(registry1.get('ellie')).toBe(ellie1)

    expect<boolean>(registry0.kick('holly', 'moderation')).toBe(true)
    await waitFor((): boolean => !holly1.active && !registry0.isOnline('holly'))
    expect<string[]>(evicted1).toEqual(['holly'])
    expect<number>(registry0.totalOnline).toBe(2)

    await registry1.close()
    await waitFor((): boolean => !registry0.isOnline('tom'))
    expect<number>(registry0.totalOnline).toBe(0)
  } finally {
    await registry0.close()
    await registry1.close()
    await link0.close()
    await link1.close()
  }
})

test('breaks simultaneous duplicate ties deterministically, preserves pipeline handlers and forwards kick reasons', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Whisper>('whisper', Whisper)
  const base = await new TestPorts().take()
  const peers = [
    {
      /**
       * Shard 0 host
       */
      hostname: '127.0.0.1',
      /**
       * Shard 0 port
       */
      port: base,
    },
    {
      /**
       * Shard 1 host
       */
      hostname: '127.0.0.1',
      /**
       * Shard 1 port
       */
      port: base + 1,
    },
  ] as const

  const link0 = await ShardLink.open({
    /**
     * Shard 0 id
     */
    id: 0,
    /**
     * Cluster peer endpoints
     */
    peers,
  })
  const link1 = await ShardLink.open({
    /**
     * Shard 1 id
     */
    id: 1,
    /**
     * Cluster peer endpoints
     */
    peers,
  })

  const evictions0: {
    readonly id: string
    readonly reason: string | undefined
  }[] = []
  const evictions1: {
    readonly id: string
    readonly reason: string | undefined
  }[] = []
  const registry0 = SessionRegistry.of<string>({
    /**
     * Shared wire protocol
     */
    protocol,
    /**
     * Shard 0 link
     */
    link: link0,
    /**
     * Records eviction id and optional reason on shard 0
     * @param _session evicted session
     * @param id evicted user id
     * @param reason optional kick reason
     */
    onEvict: (_session: Session<string>, id: string, reason?: string): void => {
      evictions0.push({ id, reason })
    },
  })
  const registry1 = SessionRegistry.of<string>({
    /**
     * Shared wire protocol
     */
    protocol,
    /**
     * Shard 1 link
     */
    link: link1,
    /**
     * Records eviction id and optional reason on shard 1
     * @param _session evicted session
     * @param id evicted user id
     * @param reason optional kick reason
     */
    onEvict: (_session: Session<string>, id: string, reason?: string): void => {
      evictions1.push({ id, reason })
    },
  })

  try {
    const race0 = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
    const race1 = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
    expect<boolean>(registry0.register('race', race0)).toBe(true)
    expect<boolean>(registry1.register('race', race1)).toBe(true)

    await waitFor(
      (): boolean =>
        !race0.active &&
        race1.active &&
        registry0.ownerOf('race') === 1 &&
        registry1.ownerOf('race') === 1,
    )
    expect<number>(registry0.totalOnline).toBe(1)
    expect<number>(registry1.totalOnline).toBe(1)

    const later0 = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
    expect<boolean>(registry0.register('race', later0)).toBe(true)
    await waitFor(
      (): boolean =>
        !race1.active &&
        later0.active &&
        registry0.ownerOf('race') === 0 &&
        registry1.ownerOf('race') === 0,
    )
    expect<number>(registry0.totalOnline).toBe(1)
    expect<number>(registry1.totalOnline).toBe(1)

    const capture = new FrameCapture()
    const streamChannel = EmbeddedChannel.of(capture, protocol.codec())
    const josh = Session.of<string>(streamChannel)
    expect<boolean>(registry1.register('josh', josh)).toBe(true)
    await waitFor((): boolean => registry0.ownerOf('josh') === 1)

    expect<boolean>(
      registry0.sendTo('josh', Whisper.of({ text: 'through-pipeline' })),
    ).toBe(true)
    await waitFor((): boolean => capture.frames.length > 0)
    const delivered = capture.frames[0]
    expect<boolean>(delivered instanceof Uint8Array).toBe(true)
    if (delivered instanceof Uint8Array) {
      expect<string>(new TextDecoder().decode(delivered)).toBe(
        '{"type":"whisper","text":"through-pipeline"}\n',
      )
    }

    expect<boolean>(registry0.kick('race', 'local-timeout')).toBe(true)
    expect<string | undefined>(evictions0.at(-1)?.reason).toBe('local-timeout')

    expect<boolean>(registry0.kick('josh', 'remote-ban')).toBe(true)
    await waitFor((): boolean => !josh.active)
    expect<string | undefined>(evictions1.at(-1)?.reason).toBe('remote-ban')
  } finally {
    await registry0.close()
    await registry1.close()
    await link0.close()
    await link1.close()
  }
})

test('evicts every displaced session on a snapshot over the limit even if onEvict throws and rejects plain UDP senders', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Whisper>('whisper', Whisper)
  const evicted: string[] = []
  const local = new LocalSessions<string>(
    0,
    64,
    (_session: Session<string>, id: string): void => {
      evicted.push(id)
      if (id === 'ellie') throw new Error('Evict callback failed')
    },
    (): boolean => true,
  )
  const fakeLink = {
    id: 1,
    isOpen: true,
    members: { has: (shard: number): boolean => shard === 2 },
    send: (): boolean => true,
  } as unknown as ShardLink
  const remote = new RemotePresence(1)
  const shards = new ShardSync<Presence>(fakeLink, 'sync', {
    snapshot: (): Presence => local.entries(),
    knows: (shard: number): boolean => remote.hasShard(shard),
    accept: (): void => undefined,
    forget: (shard: number): void => {
      remote.clearShard(shard)
    },
  })
  const sync = new RegistrySync<string>(
    fakeLink,
    protocol,
    true,
    'netify:registry:evict',
    local,
    remote,
    new RegistryFrame(64),
    shards,
    (): void => undefined,
  )

  const ellie = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
  const tom = Session.of<string>(EmbeddedChannel.of(protocol.codec()))
  local.bind('ellie', ellie)
  local.bind('tom', tom)

  expect<() => void>((): void => {
    sync.applySnapshot(2, [
      ['ellie', 10],
      ['tom', 10],
    ])
  }).toThrow('Evict callback failed')

  expect<string[]>(evicted).toEqual(['ellie', 'tom'])
  expect<number[]>([...shards.unsynced]).toEqual([2])
  expect<boolean>(ellie.active).toBe(false)
  expect<boolean>(tom.active).toBe(false)
  expect<number>(local.size).toBe(0)

  const registry = SessionRegistry.of<string>()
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
        port: 4123,
      },
      noopLink,
      protocol,
    )
    expect<boolean>(registry.register('udp-user', udpSession)).toBe(false)
    expect<number>(registry.size).toBe(0)
  } finally {
    await registry.close()
  }

  const notes = new Notes()
  const frame = new RegistryFrame(64, notes)
  const reliableChannel = EmbeddedChannel.of(protocol.reliable())
  let peerClosed = false
  const fakePeer = {
    /**
     * Simulates a full reliable send queue
     */
    send: (): void => {
      throw new SendQueueFullError()
    },
    /**
     * Records session close
     */
    close: (): void => {
      peerClosed = true
    },
  } as unknown as ReliablePeer
  const reliableSession = Session.peer<string>(
    reliableChannel,
    fakePeer,
    {
      /**
       * Ignores outbound packets
       */
      deliver: (): void => undefined,
    },
    null,
    null,
    protocol,
  )

  const encoded = protocol.encode(new Whisper({ text: 'full' }))
  if (encoded === null) throw new Error('Encode failed')

  frame.deliverBytes<string>(reliableSession, encoded, protocol, 'ellie')

  expect<boolean>(peerClosed).toBe(true)
  expect<number>(notes.warnings.length).toBe(1)
  expect<boolean>(
    notes.warnings[0]?.startsWith('Session send queue is full:') ?? false,
  ).toBe(true)
})
