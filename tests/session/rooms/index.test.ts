import { expect, test } from 'bun:test'
import {
  Channel,
  EmbeddedChannel,
  OutboundHandlerAdapter,
  ShardLink,
  TextWebSocketFrame,
  type HandlerContext,
  type ShardPeer,
  type Transport,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  Packet,
  PacketRooms,
  Session,
} from '../../../src/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'
import { Wire } from '../../fixtures/wire/index.ts'
import { TestPorts } from '../../fixtures/ports/index.ts'

/**
 * Fake socket that can refuse writes to simulate a slow consumer
 * @class
 */
class StalledWire implements Transport {
  /**
   * Made up peer address
   */
  public readonly remoteAddress: string

  /**
   * Made up peer port
   */
  public readonly remotePort: number

  /**
   * Whether the socket refuses writes
   */
  public stalled: boolean

  /**
   * Starts open and writable
   */
  public constructor() {
    this.remoteAddress = '127.0.0.1'
    this.remotePort = 1
    this.stalled = false
  }

  /**
   * Accepts bytes or refuses them while stalled
   * @param bytes outbound data
   */
  public write(bytes: Uint8Array): number {
    return this.stalled ? 0 : bytes.length
  }

  /**
   * Accepts a byte range or refuses it while stalled
   * @param _bytes source buffer
   * @param _offset first byte
   * @param length byte count
   */
  public writeRange(
    _bytes: Uint8Array,
    _offset: number,
    length: number,
  ): number {
    return this.stalled ? 0 : length
  }

  /**
   * Nothing to tear down
   */
  public end(): void {
    return undefined
  }

  /**
   * Always pauses
   */
  public pause(): boolean {
    return true
  }

  /**
   * Nothing to resume
   */
  public resume(): void {
    return undefined
  }
}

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
   * Notes one outbound message
   * @param context the connection
   * @param message outbound frame
   */
  public override write(context: HandlerContext, message: unknown): void {
    this.frames.push(message)
    context.write(message)
  }
}

/**
 * Waits for an embedded channel to produce an outbound byte chunk
 * @param channel embedded channel to drain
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
 * Announcement broadcast inside a room
 * @class
 */
class Notice extends Packet.of({ text: Field.string({ max: 32 }) }) {}

test('manages room membership, broadcasts and cleans up on disconnect', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Notice>('notice', Notice)
  const rooms = PacketRooms.of<string>()
  const alphaChannel = EmbeddedChannel.of(protocol.codec())
  const betaChannel = EmbeddedChannel.of(protocol.codec())
  const gammaChannel = EmbeddedChannel.of(protocol.codec())

  const alpha = Session.of<string>(alphaChannel)
  const beta = Session.of<string>(betaChannel)
  const gamma = Session.of<string>(gammaChannel)
  alpha.user = 'alpha'
  beta.user = 'beta'
  gamma.user = 'gamma'

  expect<boolean>(rooms.join('lobby', alpha)).toBe(true)
  expect<boolean>(rooms.join('lobby', alpha)).toBe(true)
  expect<boolean>(rooms.join('lobby', beta)).toBe(true)
  expect<boolean>(rooms.join('arena', alpha)).toBe(true)
  expect<boolean>(rooms.join('arena', gamma)).toBe(true)

  expect<number>(rooms.size).toBe(2)
  expect<number>(rooms.count('lobby')).toBe(2)
  expect<number>(rooms.count('missing')).toBe(0)
  expect<boolean>(rooms.has('lobby', alpha)).toBe(true)
  expect<boolean>(rooms.has('lobby', gamma)).toBe(false)
  expect<readonly string[]>(rooms.of(alpha)).toEqual(['lobby', 'arena'])
  expect<boolean>(rooms.group('lobby') !== null).toBe(true)
  expect<boolean>(rooms.group('missing') === null).toBe(true)

  rooms.send('lobby', Notice.of({ text: 'hello' }), {
    /**
     * Skip the sender
     */
    except: alpha,
  })
  rooms.send('missing', Notice.of({ text: 'nobody' }))

  expect<Uint8Array | null>(alphaChannel.readOutbound()).toBeNull()
  const betaBytes = betaChannel.readOutbound()
  expect<string>(new TextDecoder().decode(betaBytes ?? new Uint8Array())).toBe(
    '{"type":"notice","text":"hello"}\n',
  )

  rooms.sendWhere(
    'arena',
    Notice.of({ text: 'fight' }),
    (session: Session<string>): boolean => session.user === 'gamma',
  )
  expect<Uint8Array | null>(alphaChannel.readOutbound()).toBeNull()
  const gammaBytes = gammaChannel.readOutbound()
  expect<string>(new TextDecoder().decode(gammaBytes ?? new Uint8Array())).toBe(
    '{"type":"notice","text":"fight"}\n',
  )

  expect<boolean>(rooms.leave('lobby', beta)).toBe(true)
  expect<boolean>(rooms.leave('lobby', beta)).toBe(false)
  expect<number>(rooms.count('lobby')).toBe(1)

  await alpha.close()
  expect<boolean>(rooms.has('lobby', alpha)).toBe(false)
  expect<boolean>(rooms.has('arena', alpha)).toBe(false)
  expect<readonly string[]>(rooms.of(alpha)).toEqual([])
  expect<number>(rooms.size).toBe(1)
  expect<boolean>(rooms.group('lobby') === null).toBe(true)
  expect<number>(rooms.count('arena')).toBe(1)

  expect<boolean>(rooms.join('lobby', alpha)).toBe(false)

  expect<number>(rooms.leaveAll(gamma)).toBe(1)
  expect<number>(rooms.leaveAll(gamma)).toBe(0)
  expect<number>(rooms.size).toBe(0)

  expect<boolean>(rooms.join('temp', beta)).toBe(true)
  rooms.clear()
  expect<number>(rooms.size).toBe(0)
  expect<readonly string[]>(rooms.of(beta)).toEqual([])
})

test('enforces room, member and per-session capacity caps and rejects invalid options', (): void => {
  const protocol = BinaryProtocol.of({
    /**
     * Two-byte frame length
     */
    length: 2,
    /**
     * One-byte opcode
     */
    opcode: 1,
  }).add<Notice>(1, Notice)
  const rooms = PacketRooms.of<unknown>({
    /**
     * Cap total rooms
     */
    maxRooms: 2,
    /**
     * Cap members per room
     */
    maxMembersPerRoom: 2,
    /**
     * Cap rooms per session
     */
    maxRoomsPerSession: 1,
  })

  const first = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))
  const second = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))
  const third = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))

  expect<boolean>(rooms.join('one', first)).toBe(true)
  expect<boolean>(rooms.join('two', first)).toBe(false)
  expect<boolean>(rooms.join('one', second)).toBe(true)
  expect<boolean>(rooms.join('one', third)).toBe(false)
  expect<boolean>(rooms.join('two', third)).toBe(true)

  const fourth = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))
  expect<boolean>(rooms.join('three', fourth)).toBe(false)
  expect<number>(rooms.size).toBe(2)

  expect<() => boolean>((): boolean => rooms.join('', first)).toThrow(
    'Room name is invalid',
  )
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Negative cap is invalid
       */
      maxRooms: -1,
    }),
  ).toThrow('Max rooms is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Fractional cap is invalid
       */
      maxMembersPerRoom: 1.5,
    }),
  ).toThrow('Max members per room is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Negative per-session cap is invalid
       */
      maxRoomsPerSession: -2,
    }),
  ).toThrow('Max rooms per session is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Negative name length cap is invalid
       */
      maxNameLength: -1,
    }),
  ).toThrow('Max name length is invalid')

  const bounded = PacketRooms.of<unknown>({
    /**
     * Short room name cap
     */
    maxNameLength: 4,
  })
  expect<boolean>(bounded.join('abcd', first)).toBe(true)
  expect<boolean>(bounded.join('abcde', first)).toBe(false)

  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Empty topic prefix is invalid
       */
      topicPrefix: '',
    }),
  ).toThrow('Topic prefix is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Unknown policy name
       */
      slowConsumer: {
        /**
         * Invalid policy value
         */
        policy: 'bogus' as 'drop',
      },
    }),
  ).toThrow('Slow consumer policy is invalid')
})

test('passes slowConsumer policy through to room groups and tracks dropped and closed counts', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Notice>('notice', Notice)
  const slowWire = new StalledWire()
  const fastWire = new StalledWire()
  const slowChannel = new Channel(slowWire, {
    /**
     * Keeps test output quiet
     */
    logger: new Notes(),
    /**
     * Low ceiling to trigger backpressure immediately
     */
    highWaterMark: 1,
    /**
     * Low mark matching ceiling
     */
    lowWaterMark: 1,
    /**
     * Fast close on stalled sockets
     */
    closeTimeout: 10,
  })
  const fastChannel = new Channel(fastWire, {
    /**
     * Keeps test output quiet
     */
    logger: new Notes(),
  })
  slowChannel.activate()
  fastChannel.activate()

  const slowSession = Session.of<string>(slowChannel)
  const fastSession = Session.of<string>(fastChannel)
  const rooms = PacketRooms.of<string>({
    /**
     * Protocol for broadcasts
     */
    protocol,
    /**
     * Drop once then close on second drop
     */
    slowConsumer: {
      /**
       * Drop policy
       */
      policy: 'drop',
      /**
       * Evict after two consecutive drops
       */
      maxDrops: 2,
    },
  })

  rooms.join('lobby', slowSession)
  rooms.join('lobby', fastSession)
  slowWire.stalled = true
  slowChannel.send(new Uint8Array([1, 2]))
  expect<boolean>(slowChannel.isWritable).toBe(false)

  rooms.send('lobby', Notice.of({ text: 'one' }))
  expect<number>(rooms.dropped).toBe(1)
  expect<number>(rooms.closedSlow).toBe(0)

  rooms.send('lobby', Notice.of({ text: 'two' }))
  expect<number>(rooms.dropped).toBe(2)
  expect<number>(rooms.closedSlow).toBe(1)
  await slowSession.closed
  expect<boolean>(rooms.has('lobby', slowSession)).toBe(false)

  await fastSession.close()
  expect<number>(rooms.size).toBe(0)
  expect<number>(rooms.dropped).toBe(2)
  expect<number>(rooms.closedSlow).toBe(1)
})

test('bridges room broadcasts across shards over ShardLink with interest sync and cleanup', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Notice>('notice', Notice)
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
     * First shard id
     */
    id: 0,
    /**
     * Static cluster peers
     */
    peers,
  })
  const link1 = await ShardLink.open({
    /**
     * Second shard id
     */
    id: 1,
    /**
     * Static cluster peers
     */
    peers,
  })

  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Clustered rooms without a protocol must fail
       */
      link: link0,
    }),
  ).toThrow('Clustered rooms require a protocol')

  const rooms0 = PacketRooms.of<string>({
    /**
     * Wire protocol shared by shards
     */
    protocol,
    /**
     * Shard 0 link
     */
    link: link0,
  })
  const rooms1 = PacketRooms.of<string>({
    /**
     * Wire protocol shared by shards
     */
    protocol,
    /**
     * Shard 1 link
     */
    link: link1,
  })
  const combat0 = PacketRooms.of<string>({
    /**
     * Wire protocol shared by shards
     */
    protocol,
    /**
     * Shard 0 link
     */
    link: link0,
    /**
     * Separate prefix avoiding collisions on the same link
     */
    topicPrefix: 'combat:',
  })
  const combat1 = PacketRooms.of<string>({
    /**
     * Wire protocol shared by shards
     */
    protocol,
    /**
     * Shard 1 link
     */
    link: link1,
    /**
     * Separate prefix avoiding collisions on the same link
     */
    topicPrefix: 'combat:',
  })

  try {
    const senderChannel = EmbeddedChannel.of(protocol.codec())
    const localPeerChannel = EmbeddedChannel.of(protocol.codec())
    const remoteTcpChannel = EmbeddedChannel.of(protocol.codec())
    const wsCapture = new FrameCapture()
    const remoteWsChannel = EmbeddedChannel.of(wsCapture, protocol.websocket())
    const combatChannel = EmbeddedChannel.of(protocol.codec())

    const sender = Session.of<string>(senderChannel)
    const localPeer = Session.of<string>(localPeerChannel)
    const remoteTcp = Session.of<string>(remoteTcpChannel)
    const remoteWs = Session.of<string>(remoteWsChannel)
    const combatMember = Session.of<string>(combatChannel)

    rooms0.join('lobby', sender)
    rooms0.join('lobby', localPeer)
    rooms1.join('lobby', remoteTcp)
    rooms1.join('lobby', remoteWs)
    combat1.join('lobby', combatMember)

    await Bun.sleep(60)

    rooms0.send('lobby', Notice.of({ text: 'cross' }), {
      /**
       * Exclude origin sender on shard 0
       */
      except: sender,
    })

    const decoder = new TextDecoder()
    expect<Uint8Array | null>(senderChannel.readOutbound()).toBeNull()
    expect<string>(
      decoder.decode(localPeerChannel.readOutbound() ?? new Uint8Array()),
    ).toBe('{"type":"notice","text":"cross"}\n')

    const tcpBytes = await readNext(remoteTcpChannel)
    expect<string>(decoder.decode(tcpBytes)).toBe(
      '{"type":"notice","text":"cross"}\n',
    )
    const wsFrame = wsCapture.frames[0]
    expect<boolean>(wsFrame instanceof TextWebSocketFrame).toBe(true)
    if (wsFrame instanceof TextWebSocketFrame) {
      expect<string | null>(wsFrame.rawText).toBe(
        '{"type":"notice","text":"cross"}',
      )
    }

    expect<Uint8Array | null>(combatChannel.readOutbound()).toBeNull()

    combat0.send('lobby', Notice.of({ text: 'clash' }))
    const combatBytes = await readNext(combatChannel)
    expect<string>(decoder.decode(combatBytes)).toBe(
      '{"type":"notice","text":"clash"}\n',
    )
    expect<Uint8Array | null>(remoteTcpChannel.readOutbound()).toBeNull()

    rooms1.leave('lobby', remoteTcp)
    await remoteWs.close()
    await Bun.sleep(60)

    const sentBeforeEmpty = link0.stats.sent
    rooms0.send('lobby', Notice.of({ text: 'local-only' }))
    rooms0.send('desert', Notice.of({ text: 'nobody' }))
    expect<number>(link0.stats.sent).toBe(sentBeforeEmpty)

    const afterCloseChannel = EmbeddedChannel.of(protocol.codec())
    const afterCloseMember = Session.of<string>(afterCloseChannel)
    rooms1.join('arena', afterCloseMember)
    await Bun.sleep(60)

    await rooms1.close()
    expect<number>(rooms1.size).toBe(0)
    await Bun.sleep(60)

    const sentAfterClose = link0.stats.sent
    rooms0.send('arena', Notice.of({ text: 'quiet' }))
    expect<number>(link0.stats.sent).toBe(sentAfterClose)
    expect<Uint8Array | null>(afterCloseChannel.readOutbound()).toBeNull()
  } finally {
    await rooms0.close()
    await rooms1.close()
    await combat0.close()
    await combat1.close()
    await link0.close()
    await link1.close()
  }
})

test('drops unsynced absent or closed shards, survives re-entrant send and ignores malformed remote frames', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Notice>('notice', Notice)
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
    {
      /**
       * Shard 2 host
       */
      hostname: '127.0.0.1',
      /**
       * Shard 2 port
       */
      port: base + 2,
    },
  ] as const

  const link0 = await ShardLink.open({
    /**
     * Origin shard id
     */
    id: 0,
    /**
     * Cluster peers
     */
    peers,
  })
  const link1 = await ShardLink.open({
    /**
     * Shard with no room handler registered
     */
    id: 1,
    /**
     * Cluster peers
     */
    peers,
  })
  const link2 = await ShardLink.open({
    /**
     * Shard whose room sync returns false
     */
    id: 2,
    /**
     * Cluster peers
     */
    peers,
  })

  link2.handle('netify:rooms:sync', (): boolean => false)

  const rooms0 = PacketRooms.of<string>({
    /**
     * Wire protocol for broadcasts
     */
    protocol,
    /**
     * Origin shard link
     */
    link: link0,
    /**
     * Short cap to exercise name bounds
     */
    maxNameLength: 16,
  })

  try {
    await Bun.sleep(80)

    const beforeAbsent = link0.stats.sent
    rooms0.send('missing', Notice.of({ text: 'dropped' }))
    rooms0.send('', Notice.of({ text: 'empty-name' }))
    rooms0.send('x'.repeat(17), Notice.of({ text: 'too-long' }))
    expect<number>(link0.stats.sent).toBe(beforeAbsent)

    const rooms1 = PacketRooms.of<string>({
      /**
       * Wire protocol for shard 1
       */
      protocol,
      /**
       * Shard 1 link
       */
      link: link1,
      /**
       * Same cap as shard 0
       */
      maxNameLength: 16,
    })

    try {
      const remoteChannel = EmbeddedChannel.of(protocol.codec())
      const remoteSession = Session.of<string>(remoteChannel)
      rooms1.join('main', remoteSession)
      await Bun.sleep(80)

      /**
       * Triggers a re-entrant room send while local delivery runs
       * @class
       */
      class ReentrantHook extends OutboundHandlerAdapter {
        /**
         * Whether the inner send has fired
         */
        private fired: boolean

        /**
         * Starts unarmed
         */
        public constructor() {
          super()

          this.fired = false
        }

        /**
         * Sends to another room on the first outbound write
         * @param context channel pipeline context
         * @param message outbound packet or bytes
         */
        public override write(context: HandlerContext, message: unknown): void {
          if (!this.fired) {
            this.fired = true
            rooms0.send('local-only', Notice.of({ text: 'inner' }))
          }

          context.write(message)
        }
      }

      const triggerChannel = EmbeddedChannel.of(
        new ReentrantHook(),
        protocol.websocket(),
      )
      const localOnlyChannel = EmbeddedChannel.of(protocol.codec())
      rooms0.join('main', Session.of<string>(triggerChannel))
      rooms0.join('local-only', Session.of<string>(localOnlyChannel))

      rooms0.send('main', Notice.of({ text: 'outer' }))

      const decoder = new TextDecoder()
      const remoteBytes = await readNext(remoteChannel)
      expect<string>(decoder.decode(remoteBytes)).toBe(
        '{"type":"notice","text":"outer"}\n',
      )
      expect<string>(
        decoder.decode(localOnlyChannel.readOutbound() ?? new Uint8Array()),
      ).toBe('{"type":"notice","text":"inner"}\n')

      const validBody = protocol.encode(Notice.of({ text: 'ok' }))
      if (validBody === null) throw new Error('Encoding failed')

      const longName = new Uint8Array(4 + 60 + validBody.length)
      longName[3] = 60
      longName.fill(0x61, 4, 64)
      longName.set(validBody, 64)

      const emptyBody = new Uint8Array(8)
      emptyBody[3] = 4
      emptyBody.set(new TextEncoder().encode('main'), 4)

      const zeroName = new Uint8Array(4 + validBody.length)
      zeroName.set(validBody, 4)

      const unknownRoom = new Uint8Array(4 + 5 + validBody.length)
      unknownRoom[3] = 5
      unknownRoom.set(new TextEncoder().encode('ghost'), 4)
      unknownRoom.set(validBody, 9)

      link0.bytes.relay([1], 'netify:rooms:data', new Uint8Array([0, 0, 0, 1]))
      link0.bytes.relay([1], 'netify:rooms:data', zeroName)
      link0.bytes.relay([1], 'netify:rooms:data', longName)
      link0.bytes.relay([1], 'netify:rooms:data', emptyBody)
      link0.bytes.relay([1], 'netify:rooms:data', unknownRoom)
      await Bun.sleep(60)

      expect<Uint8Array | null>(remoteChannel.readOutbound()).toBeNull()
    } finally {
      await rooms1.close()
    }
  } finally {
    await rooms0.close()
    await link0.close()
    await link1.close()
    await link2.close()
  }
})

test('reaches every room on a shard that hosts more than the local limit', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Notice>('notice', Notice)
  const base = await new TestPorts().take()
  const peers = [0, 1].map((shard: number): ShardPeer => ({
    hostname: '127.0.0.1',
    port: base + shard,
  }))
  const near = await ShardLink.open({ id: 0, peers })
  const far = await ShardLink.open({ id: 1, peers })
  const small = PacketRooms.of<string>({ protocol, link: near, maxRooms: 1 })
  const large = PacketRooms.of<string>({ protocol, link: far })

  try {
    const wires = ['red', 'green', 'blue'].map((room: string): Wire => {
      const wire = new Wire()
      const channel = new Channel(wire, { logger: new Notes() })
      channel.pipeline.addLast('codec', protocol.codec())
      channel.activate()
      large.join(room, Session.of<string>(channel))
      return wire
    })
    await Bun.sleep(100)

    for (const room of ['red', 'green', 'blue']) {
      small.send(room, Notice.of({ text: room }))
    }

    await Bun.sleep(100)
    expect<string[]>(
      wires.map((wire: Wire): string => Buffer.from(wire.bytes).toString()),
    ).toEqual(
      ['red', 'green', 'blue'].map(
        (room: string): string => `{"type":"notice","text":"${room}"}\n`,
      ),
    )
  } finally {
    await small.close()
    await large.close()
    await near.close()
    await far.close()
  }
})
