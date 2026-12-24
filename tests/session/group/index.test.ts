import { expect, test } from 'bun:test'
import {
  Channel,
  EmbeddedChannel,
  OutboundHandlerAdapter,
  TextWebSocketFrame,
  WebSocketFrameEncoder,
  type HandlerContext,
  type Transport,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  MessagePackProtocol,
  Packet,
  PacketCodec,
  PacketRooms,
  Session,
  XmlProtocol,
  type Protocol,
} from '../../../src/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'
import { Wire } from '../../fixtures/wire/index.ts'

/**
 * Fake socket that can stall writes to trigger channel backpressure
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
   * Accepted writes in order
   */
  public readonly writes: Uint8Array[]

  /**
   * Whether the socket currently refuses writes
   */
  public stalled: boolean

  /**
   * Whether the channel closed the socket
   */
  public ended: boolean

  /**
   * Starts open and writable
   */
  public constructor() {
    this.remoteAddress = '127.0.0.1'
    this.remotePort = 1
    this.writes = []
    this.stalled = false
    this.ended = false
  }

  /**
   * Accepts bytes or refuses them while stalled
   * @param bytes outbound data
   */
  public write(bytes: Uint8Array): number {
    if (this.stalled) return 0

    this.writes.push(bytes.slice())
    return bytes.length
  }

  /**
   * Accepts a byte range or refuses it while stalled
   * @param bytes source buffer
   * @param offset first byte
   * @param length byte count
   */
  public writeRange(bytes: Uint8Array, offset: number, length: number): number {
    if (this.stalled) return 0

    this.writes.push(bytes.slice(offset, offset + length))
    return length
  }

  /**
   * Marks the socket ended
   */
  public end(): void {
    this.ended = true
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
 * Someone's score going up
 * @class
 */
class Score extends Packet.of({ points: Field.uint32() }) {}

test('encodes once for every member but the one left out and forgets those who leave', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Score>(
    1,
    Score,
  )
  const wires = [new Wire(), new Wire(), new Wire()]
  const sessions = wires.map((wire: Wire): Session<string> => {
    const channel = new Channel(wire, {
      /**
       * Keeps failures out of the test output
       */
      logger: new Notes(),
    })
    channel.activate()
    return Session.of<string>(channel)
  })
  const [first, second, third] = sessions
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error('Sessions are missing')
  }

  const room = protocol.group<string>()
  for (const session of sessions) room.add(session)

  expect<number>(room.send(Score.of({ points: 42 }), first)).toBe(2)
  await second.channel.flushed()

  expect<number[]>([...(wires[0]?.bytes ?? [])]).toEqual([])
  expect<number[]>([...(wires[1]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 42])
  expect<number[]>([...(wires[2]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 42])

  await third.close()

  expect<boolean>(room.has(third)).toBe(false)
  expect<Session<string>[]>([...room]).toEqual([first, second])
  expect((): number => room.send(new Date())).toThrow('Packet is unknown')

  /**
   * Captures outbound messages written through a pipeline
   * @class
   */
  class Capture extends OutboundHandlerAdapter {
    /**
     * Messages written in order
     */
    public readonly sent: unknown[]

    /**
     * Starts empty
     */
    public constructor() {
      super()

      this.sent = []
    }

    /**
     * Notes one outbound message
     * @param context the connection
     * @param message what went out
     */
    public override write(context: HandlerContext, message: unknown): void {
      this.sent.push(message)
      context.write(message)
    }
  }

  const json = JsonProtocol.of().add<Score>('score', Score)
  const webRoom = json.group<string>()
  const captureA = new Capture()
  const captureB = new Capture()
  const alpha = EmbeddedChannel.of(captureA, json.websocket())
  const beta = EmbeddedChannel.of(captureB, json.websocket())
  webRoom.add(Session.of<string>(alpha)).add(Session.of<string>(beta))

  expect<number>(webRoom.send(Score.of({ points: 9 }))).toBe(2)

  const frameA = captureA.sent[0]
  const frameB = captureB.sent[0]
  expect<boolean>(frameA instanceof TextWebSocketFrame).toBe(true)
  expect<unknown>(frameA).toBe(frameB)
  if (frameA instanceof TextWebSocketFrame) {
    expect<string | null>(frameA.rawText).toBe('{"type":"score","points":9}')
    expect<number>(frameA.textByteLength).toBe(27)
    expect<boolean>(frameA.hasContent).toBe(false)
  }

  const empty = json.group<string>()
  expect<number>(empty.send(new Date())).toBe(0)
  const solo = json.group<string>()
  const soloSession = Session.of<string>(alpha)
  solo.add(soloSession)
  expect<number>(solo.send(new Date(), soloSession)).toBe(0)
})

test('encodes once for matching members in sendWhere and skips encoding on empty match', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Score>(
    1,
    Score,
  )
  const wires = [new Wire(), new Wire(), new Wire()]
  const sessions = wires.map((wire: Wire, index: number): Session<number> => {
    const channel = new Channel(wire, {
      /**
       * Keeps logs out of the test output
       */
      logger: new Notes(),
    })
    channel.activate()
    const session = Session.of<number>(channel)
    session.user = index
    return session
  })

  const room = protocol.group<number>()
  for (const session of sessions) room.add(session)

  room.sendWhere(new Date(), (): boolean => false)
  room.sendWhere(
    Score.of({ points: 77 }),
    (session: Session<number>): boolean => (session.user ?? -1) % 2 === 0,
  )
  await sessions[0]?.channel.flushed()
  await sessions[2]?.channel.flushed()

  expect<number[]>([...(wires[0]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 77])
  expect<number[]>([...(wires[1]?.bytes ?? [])]).toEqual([])
  expect<number[]>([...(wires[2]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 77])

  /**
   * Captures outbound WebSocket frames written through a pipeline
   * @class
   */
  class FrameCapture extends OutboundHandlerAdapter {
    /**
     * Outbound frames seen in order
     */
    public readonly sent: unknown[]

    /**
     * Starts empty
     */
    public constructor() {
      super()

      this.sent = []
    }

    /**
     * Notes one outbound message
     * @param context the connection
     * @param message what went out
     */
    public override write(context: HandlerContext, message: unknown): void {
      this.sent.push(message)
      context.write(message)
    }
  }

  const json = JsonProtocol.of().add<Score>('score', Score)
  const webRoom = json.group<string>()
  const captures = [new FrameCapture(), new FrameCapture(), new FrameCapture()]
  const webSessions = captures.map(
    (capture: FrameCapture, index: number): Session<string> => {
      const channel = EmbeddedChannel.of(capture, json.websocket())
      const session = Session.of<string>(channel)
      session.user = index === 1 ? 'skip' : 'keep'
      webRoom.add(session)
      return session
    },
  )
  expect<number>(webSessions.length).toBe(3)

  webRoom.sendWhere(
    Score.of({ points: 12 }),
    (session: Session<string>): boolean => session.user === 'keep',
  )

  expect<boolean>(captures[0]?.sent[0] instanceof TextWebSocketFrame).toBe(true)
  expect<number>(captures[1]?.sent.length ?? 0).toBe(0)
  expect<unknown>(captures[0]?.sent[0]).toBe(captures[2]?.sent[0])
})

test('ignores closed sessions and detaches retired groups on leave', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Score>(
    1,
    Score,
  )
  const channel = EmbeddedChannel.of(protocol.codec())
  const session = Session.of<string>(channel)
  const temporary = protocol.group<string>()
  const kept = protocol.group<string>()

  temporary.add(session)
  kept.add(session)
  expect<boolean>(temporary.remove(session)).toBe(true)
  expect<boolean>(temporary.has(session)).toBe(false)
  expect<boolean>(kept.has(session)).toBe(true)

  const rooms = PacketRooms.of<string>({ protocol })
  expect<boolean>(rooms.join('lobby', session)).toBe(true)
  rooms.clear()
  expect<number>(rooms.size).toBe(0)

  const originalRemove = temporary.remove.bind(temporary)
  let retiredRemoves = 0
  temporary.remove = (member: Session<string>): boolean => {
    retiredRemoves += 1
    return originalRemove(member)
  }

  await session.close()
  expect<number>(retiredRemoves).toBe(0)
  expect<boolean>(kept.has(session)).toBe(false)
  expect<number>(kept.size).toBe(0)

  let encodesAfterClose = 0
  const originalEncode = protocol.encode.bind(protocol)
  protocol.encode = (packet: unknown): Uint8Array | null => {
    encodesAfterClose += 1
    return originalEncode(packet)
  }
  session.send(Score.of({ points: 5 }))
  expect<number>(encodesAfterClose).toBe(0)

  const fresh = protocol.group<string>()
  fresh.add(session)
  expect<number>(fresh.size).toBe(0)
  expect<boolean>(fresh.has(session)).toBe(false)
})

test('enforces slow-consumer drop, maxDrops and close policies across stream and WebSocket groups', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({
    /**
     * Two-byte frame length
     */
    length: 2,
    /**
     * One-byte opcode
     */
    opcode: 1,
  }).add<Score>(1, Score)
  const fastWire = new StalledWire()
  const slowWire = new StalledWire()
  const makeChannel = (wire: StalledWire, lowMark: boolean): Channel => {
    const channel = new Channel(wire, {
      /**
       * Keeps logs out of test output
       */
      logger: new Notes(),
      ...(lowMark
        ? {
            /**
             * Low mark so a single stalled write flips writability off
             */
            highWaterMark: 1,
            /**
             * Low mark matching the ceiling
             */
            lowWaterMark: 1,
            /**
             * Short close timeout for stalled sockets
             */
            closeTimeout: 10,
          }
        : {}),
    })
    channel.activate()
    return channel
  }

  const fastChannel = makeChannel(fastWire, false)
  const slowChannel = makeChannel(slowWire, true)
  const fast = Session.of<string>(fastChannel)
  const slow = Session.of<string>(slowChannel)
  const events: string[] = []
  const group = protocol.group<string>({
    /**
     * Drop twice then close the stalled session
     */
    slowConsumer: {
      /**
       * Drop frames for unwritable channels
       */
      policy: 'drop',
      /**
       * Close on the second consecutive drop
       */
      maxDrops: 2,
      /**
       * Records policy actions
       */
      onSlow: (
        _channel: Channel,
        action: 'drop' | 'close',
        drops: number,
      ): void => {
        events.push(`${action}:${String(drops)}`)
      },
    },
  })
  group.add(fast).add(slow)

  slowWire.stalled = true
  slowChannel.send(new Uint8Array([1, 2]))
  expect<boolean>(slowChannel.isWritable).toBe(false)

  expect<number>(group.send(Score.of({ points: 10 }))).toBe(1)
  expect<number>(group.dropped).toBe(1)
  expect<number>(group.closedSlow).toBe(0)
  expect<boolean>(group.has(slow)).toBe(true)

  expect<number>(group.send(Score.of({ points: 20 }))).toBe(1)
  expect<number>(group.dropped).toBe(2)
  expect<number>(group.closedSlow).toBe(1)
  expect<boolean>(group.has(slow)).toBe(false)
  expect<string[]>(events).toEqual(['drop:1', 'close:2'])
  await slow.closed
  expect<boolean>(slow.active).toBe(false)

  const json = JsonProtocol.of().add<Score>('score', Score)
  const wsFastWire = new StalledWire()
  const wsSlowWire = new StalledWire()
  const wsFastChannel = makeChannel(wsFastWire, false)
  const wsSlowChannel = makeChannel(wsSlowWire, true)
  wsFastChannel.pipeline
    .addLast<WebSocketFrameEncoder>(
      'ws-enc',
      new WebSocketFrameEncoder({
        /**
         * Server frames are unmasked
         */
        maskPayload: false,
      }),
    )
    .addLast('codec', json.websocket())
  wsSlowChannel.pipeline
    .addLast<WebSocketFrameEncoder>(
      'ws-enc',
      new WebSocketFrameEncoder({
        /**
         * Server frames are unmasked
         */
        maskPayload: false,
      }),
    )
    .addLast('codec', json.websocket())

  const wsFast = Session.of<string>(wsFastChannel)
  const wsSlow = Session.of<string>(wsSlowChannel)
  const wsGroup = json.group<string>({
    /**
     * Immediately close unwritable WebSocket members
     */
    slowConsumer: {
      /**
       * Close policy
       */
      policy: 'close',
    },
  })
  wsGroup.add(wsFast).add(wsSlow)

  wsSlowWire.stalled = true
  wsSlowChannel.send(new Uint8Array([1, 2]))
  expect<boolean>(wsSlowChannel.isWritable).toBe(false)

  expect<number>(wsGroup.send(Score.of({ points: 33 }))).toBe(1)
  expect<number>(wsGroup.closedSlow).toBe(1)
  expect<boolean>(wsGroup.has(wsSlow)).toBe(false)
  await wsSlow.closed
  expect<boolean>(wsSlow.active).toBe(false)

  await fast.close()
  await wsFast.close()
})

test('delivers pre-encoded wire bytes across stream and WebSocket sessions via sendEncoded', async (): Promise<void> => {
  const json = JsonProtocol.of().add<Score>('score', Score)
  const streamWire = new Wire()
  const streamChannel = new Channel(streamWire, {
    /**
     * Keeps test output quiet
     */
    logger: new Notes(),
  })
  streamChannel.activate()
  const skippedWire = new Wire()
  const skippedChannel = new Channel(skippedWire, {
    /**
     * Keeps test output quiet
     */
    logger: new Notes(),
  })
  skippedChannel.activate()

  /**
   * Captures outbound WebSocket frames
   * @class
   */
  class FrameCollector extends OutboundHandlerAdapter {
    /**
     * Captured outbound frames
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
     * Records one outbound frame
     * @param context the connection
     * @param message frame written out
     */
    public override write(context: HandlerContext, message: unknown): void {
      this.frames.push(message)
      context.write(message)
    }
  }

  const collector = new FrameCollector()
  const wsChannel = EmbeddedChannel.of(collector, json.websocket())
  const streamSession = Session.of<string>(streamChannel)
  const skippedSession = Session.of<string>(skippedChannel)
  const wsSession = Session.of<string>(wsChannel)

  const group = json.group<string>()
  group.add(streamSession).add(skippedSession).add(wsSession)

  const bytes = json.encode(Score.of({ points: 99 }))
  if (bytes === null) throw new Error('Encoding failed')

  expect<number>(group.sendEncoded(bytes, skippedSession)).toBe(2)
  await streamChannel.flushed()

  expect<string>(new TextDecoder().decode(streamWire.bytes)).toBe(
    '{"type":"score","points":99}\n',
  )
  expect<number>(skippedWire.bytes.length).toBe(0)

  const frame = collector.frames[0]
  expect<boolean>(frame instanceof TextWebSocketFrame).toBe(true)
  if (frame instanceof TextWebSocketFrame) {
    expect<string | null>(frame.rawText).toBe('{"type":"score","points":99}')
  }

  await streamSession.close()
  await skippedSession.close()
  await wsSession.close()
})

test('relays server-only packets to reliable UDP peers without decoding and caches null rawFrame', async (): Promise<void> => {
  /**
   * Server-only broadcast packet
   * @class
   */
  class Alert extends Packet.of({ text: Field.string({ max: 2048 }) }) {}

  const protocols: Protocol[] = [
    BinaryProtocol.of({
      /**
       * Two byte length
       */
      length: 2,
      /**
       * One byte opcode
       */
      opcode: 1,
      /**
       * Server role
       */
      role: 'server',
    }).add<Alert>(7, Alert, 'server'),
    MessagePackProtocol.of({
      /**
       * Server role
       */
      role: 'server',
    }).add<Alert>('alert', Alert, 'server'),
    JsonProtocol.of({
      /**
       * Server role
       */
      role: 'server',
    }).add<Alert>('alert', Alert, 'server'),
    XmlProtocol.of({
      /**
       * Server role
       */
      role: 'server',
    }).add<Alert>('alert', Alert, 'server'),
  ]

  const sampleAlert = Alert.of({ text: 'server-only' })

  for (const protocol of protocols) {
    const bytes = protocol.encode(sampleAlert)
    if (bytes === null) throw new Error('Encoding failed')

    let decodeCalls = 0
    protocol.decode = (): object | null => {
      decodeCalls += 1
      throw new Error('Unexpected decode')
    }

    const defaultSent: { readonly lane: number; readonly bytes: Uint8Array }[] =
      []
    const defaultCodec = protocol.reliable({
      /**
       * Default lane without class overrides
       */
      lane: 2,
    })
    expect<boolean>(defaultCodec.hasLanes).toBe(false)
    expect<number>(defaultCodec.defaultLane).toBe(2)

    const defaultChannel = EmbeddedChannel.of(defaultCodec)
    const defaultPeer = {
      /**
       * Every lane is ordered
       */
      deliveryOf: (): string => 'reliable-ordered',
      /**
       * Captures lane and payload
       * @param lane target lane
       * @param payload encoded wire bytes
       */
      send: (lane: number, payload: Uint8Array): void => {
        defaultSent.push({ lane, bytes: payload })
      },
      /**
       * No-op close
       */
      close: (): void => undefined,
    }
    const defaultSession = defaultCodec.session<string>(
      defaultChannel,
      defaultPeer as never,
    )

    const defaultGroup = protocol.group<string>().add(defaultSession)
    expect<number>(defaultGroup.sendEncoded(bytes)).toBe(1)
    expect<number>(decodeCalls).toBe(0)
    expect<number>(defaultSent.length).toBe(1)
    expect<number | undefined>(defaultSent[0]?.lane).toBe(2)

    const lanedSent: { readonly lane: number; readonly bytes: Uint8Array }[] =
      []
    const lanedCodec = protocol.reliable({
      /**
       * Default lane
       */
      lane: 0,
      /**
       * Dedicated lane for Alert
       */
      lanes: new Map([[Alert, 3]]),
    })
    expect<boolean>(lanedCodec.hasLanes).toBe(true)
    expect<number>(lanedCodec.laneForType(Alert)).toBe(3)

    const lanedChannel = EmbeddedChannel.of(lanedCodec)
    const lanedPeer = {
      /**
       * Every lane is ordered
       */
      deliveryOf: (): string => 'reliable-ordered',
      /**
       * Captures lane and payload
       * @param lane target lane
       * @param payload encoded wire bytes
       */
      send: (lane: number, payload: Uint8Array): void => {
        lanedSent.push({ lane, bytes: payload })
      },
      /**
       * No-op close
       */
      close: (): void => undefined,
    }
    const lanedSession = lanedCodec.session<string>(
      lanedChannel,
      lanedPeer as never,
    )

    const lanedGroup = protocol.group<string>().add(lanedSession)
    expect<number>(lanedGroup.sendEncoded(bytes)).toBe(1)
    expect<number>(lanedGroup.sendPreEncoded(sampleAlert, bytes)).toBe(1)
    expect<number>(decodeCalls).toBe(0)
    expect<number[]>(
      lanedSent.map((item: { readonly lane: number }): number => item.lane),
    ).toEqual([3, 3])
  }

  const compressed = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Server role
     */
    role: 'server',
    /**
     * Compress large broadcasts
     */
    compression: {
      /**
       * Low threshold to force compression
       */
      threshold: 32,
    },
  }).add<Alert>(7, Alert, 'server')
  const compressedBytes = compressed.encode(
    Alert.of({ text: 'compressed-'.repeat(20) }),
  )
  if (compressedBytes === null) throw new Error('Encoding failed')

  expect<number | undefined>(compressedBytes[2]).toBe(1)
  expect<unknown>(compressed.packetType(compressedBytes)).toBeNull()

  const compressedLanes: number[] = []
  const compressedCodec = compressed.reliable({
    /**
     * Fallback lane for compressed frames
     */
    lane: 1,
    /**
     * Dedicated lane for uncompressed Alert
     */
    lanes: new Map([[Alert, 4]]),
  })
  const compressedChannel = EmbeddedChannel.of(compressedCodec)
  const compressedSession = compressedCodec.session<string>(compressedChannel, {
    /**
     * Every lane is ordered
     */
    deliveryOf: (): string => 'reliable-ordered',
    /**
     * Records relayed lane
     * @param lane target lane
     */
    send: (lane: number): void => {
      compressedLanes.push(lane)
    },
    /**
     * No-op close
     */
    close: (): void => undefined,
  } as never)
  const compressedGroup = compressed.group<string>().add(compressedSession)
  expect<number>(compressedGroup.sendEncoded(compressedBytes)).toBe(1)
  expect<number[]>(compressedLanes).toEqual([1])

  /**
   * Framed codec returning null from rawFrame to verify single-slot null caching
   * @class
   */
  class NullRawCodec extends PacketCodec {
    /**
     * Number of rawFrame calls observed across instances
     */
    public static rawCalls = 0

    /**
     * @param protocol underlying protocol
     */
    public constructor(protocol: Protocol) {
      super(protocol, {})
    }

    /**
     * Advertises framed outbound delivery
     */
    public override framed(): boolean {
      return true
    }

    /**
     * Advertises direct WebSocket framing support
     */
    public override directFrame(): boolean {
      return true
    }

    /**
     * Enables direct outbound dispatch on test channels
     */
    public override get soleOutbound(): boolean {
      return true
    }

    /**
     * Returns null for every frame
     * @param bytes encoded packet bytes
     */
    public override rawFrame(bytes: Uint8Array): Uint8Array | string | null {
      if (bytes.length === 0) return null

      NullRawCodec.rawCalls += 1
      return null
    }

    /**
     * Returns the bytes unchanged as a framed message
     * @param bytes encoded packet bytes
     */
    public override frame(bytes: Uint8Array): unknown {
      return bytes
    }

    /**
     * No-op inbound decoder
     */
    protected override decode(): void {
      return
    }
  }

  const json = JsonProtocol.of().add<Score>('score', Score)
  const wireA = new Wire()
  const wireB = new Wire()
  const wireC = new Wire()
  const makeNullRawChannel = (wire: Wire): Channel => {
    const channel = new Channel(wire, {
      /**
       * Keeps logs quiet
       */
      logger: new Notes(),
    })
    channel.pipeline.addLast<NullRawCodec>('codec', new NullRawCodec(json))
    channel.activate()
    return channel
  }

  const channelA = makeNullRawChannel(wireA)
  const channelB = makeNullRawChannel(wireB)
  const channelC = makeNullRawChannel(wireC)
  const sessionA = Session.of<string>(channelA)
  const sessionB = Session.of<string>(channelB)
  const sessionC = Session.of<string>(channelC)
  const streamChannel = EmbeddedChannel.of(json.codec())
  const streamSession = Session.of<string>(streamChannel)

  const cachedGroup = json
    .group<string>()
    .add(streamSession)
    .add(sessionA)
    .add(sessionB)
    .add(sessionC)
  const score = Score.of({ points: 5 })
  const scoreBytes = json.encode(score)
  if (scoreBytes === null) throw new Error('Encoding failed')

  NullRawCodec.rawCalls = 0
  expect<number>(cachedGroup.sendEncoded(scoreBytes)).toBe(4)
  expect<number>(NullRawCodec.rawCalls).toBe(1)

  NullRawCodec.rawCalls = 0
  cachedGroup.sendWhere(score, (): boolean => true)
  expect<number>(NullRawCodec.rawCalls).toBe(1)

  await sessionA.close()
  await sessionB.close()
  await sessionC.close()
  await streamSession.close()
})
