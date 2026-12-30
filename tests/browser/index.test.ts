import { expect, test } from 'bun:test'
import {
  ByteBuf,
  ShardLink,
  ShardMap,
  WebSocketBootstrap,
  type WebSocketChannel,
} from '@netifyjs/netify'

import {
  BrowserBinaryProtocol,
  BrowserBinaryReader,
  BrowserJsonProtocol,
  BrowserMessagePackProtocol,
  BrowserMessagePackReader,
  BrowserMessagePackWriter,
  BrowserProtocol,
  DecoderError,
  EncoderError,
  Field,
  Move,
  Packet,
  ProtocolClient,
  Refused,
  type BrowserBinaryWriter,
  type BrowserCloseEvent,
  type BrowserMessageEvent,
  type BrowserSocket,
  type BrowserSocketConstructor,
  type NumberField,
  type TextField,
} from '../../src/browser/index.ts'
import {
  BinaryProtocol,
  BrowserBinaryProtocol as RootBrowserBinaryProtocol,
  BrowserJsonProtocol as RootBrowserJsonProtocol,
  BrowserMessagePackProtocol as RootBrowserMessagePackProtocol,
  BrowserProtocol as RootBrowserProtocol,
  JsonProtocol,
  MessagePackProtocol,
  Moved,
  PacketDispatcher,
  ProtocolClient as RootProtocolClient,
  on,
  when,
  type BinaryFrameCodec,
  type MessagePackFrameCodec,
  type Session,
  type TextFrameCodec,
} from '../../src/index.ts'
import { Resumed } from '../../src/control/index.ts'
import { Notes } from '../fixtures/tally/index.ts'
import { TestPorts } from '../fixtures/ports/index.ts'

/**
 * Chat packet shared across browser and server tests
 * @class
 */
class Chat extends Packet.of({
  room: Field.uint16(),
  text: Field.string({ max: 128 }),
}) {}

/**
 * RPC request asking the server to double a number
 * @class
 */
class Double extends Packet.of({ value: Field.int32() }) {}

/**
 * RPC reply carrying a doubled number
 * @class
 */
class Doubled extends Packet.of({ result: Field.int32() }) {}

/**
 * RPC request that pauses before replying
 * @class
 */
class Delay extends Packet.of({ ms: Field.uint16() }) {}

/**
 * Nested coordinates used inside rich packets
 * @class
 */
class Point extends Packet.of({
  x: Field.int16(),
  y: Field.int16(),
}) {}

/**
 * Discriminated variant carrying a sword strike
 * @class
 */
class Slash extends Packet.of({
  damage: Field.uint16(),
}) {}

/**
 * Discriminated variant carrying a healing spell
 * @class
 */
class Heal extends Packet.of({
  amount: Field.uint8(),
}) {}

/**
 * Packet exercising every major field kind on the binary wire
 * @class
 */
class RichPacket extends Packet.of({
  small: Field.int8(),
  byte: Field.uint8(),
  short: Field.int16(),
  ushort: Field.uint16(),
  signed: Field.int32(),
  unsigned: Field.uint32(),
  single: Field.float32(),
  double: Field.float64(),
  quantized: Field.quantized({ min: -100, max: 100, bits: 16 }),
  zigzag: Field.varint(),
  count: Field.varuint(),
  bigSigned: Field.int64(),
  bigUnsigned: Field.uint64(),
  active: Field.boolean(),
  label: Field.string({ max: 64 }),
  fixedBytes: Field.bytes({ length: 4 }),
  prefixedBytes: Field.bytes({ prefix: 1, max: 16 }),
  id: Field.uuid(),
  flags: Field.flags(['admin', 'muted', 'ready']),
  created: Field.date(),
  role: Field.choice(['guest', 'member', 'owner']),
  tag: Field.literal('v1'),
  scores: Field.list<number>(Field.uint16(), { max: 8 }),
  badges: Field.set<string>(Field.string({ max: 16 }), { max: 8 }),
  pair: Field.tuple<[NumberField, TextField]>([
    Field.uint8(),
    Field.string({ max: 16 }),
  ]),
  stats: Field.map<string, number>(Field.string({ max: 16 }), Field.int16(), {
    max: 8,
  }),
  either: Field.union<[NumberField, TextField]>([
    Field.uint16(),
    Field.string({ max: 16 }),
  ]),
  action: Field.discriminated('kind', { slash: Slash, heal: Heal }),
  note: Field.optional<string>(Field.string({ max: 32 })),
  origin: Field.packet<Point>(Point),
  meta: Field.json({ depth: 4 }),
  level: Field.default<number>(Field.uint8(), 1),
  scaled: Field.transform<number, number>(Field.uint16(), {
    /**
     * Scales stored hundredths back to a float
     * @param wire hundredths value
     */
    decode: (wire: number): number => wire / 100,
    /**
     * Converts a float into hundredths
     * @param value float value
     */
    encode: (value: number): number => Math.round(value * 100),
  }),
  custom: Field.custom<number>({
    /**
     * Accepts non-negative bytes
     * @param value candidate byte
     */
    refusal: (value: unknown): string | null =>
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 255
        ? null
        : 'Custom byte is invalid',
    /**
     * Reads one byte off the wire
     * @param reader binary reader
     */
    read: (reader): number =>
      (reader as unknown as BrowserBinaryReader).uint8(),
    /**
     * Writes one byte onto the wire
     * @param value byte value
     * @param writer binary writer
     */
    write: (value: number, writer): void => {
      ;(writer as unknown as BrowserBinaryWriter).uint8(value)
    },
  }),
}) {}

/**
 * Packet holding MessagePack fields including bigint and bytes
 * @class
 */
class BlobPacket extends Packet.of({
  id: Field.uint64(),
  payload: Field.bytes({ max: 64 }),
  origin: Field.packet<Point>(Point),
  tags: Field.list<string>(Field.string({ max: 16 }), { max: 8 }),
}) {}

/**
 * Packet requesting a shard transfer
 * @class
 */
class Travel extends Packet.of({ shard: Field.uint8() }) {}

/**
 * Server handler echoing chat and answering RPC calls
 * @class
 */
class GameRoutes {
  /**
   * Echoes chat text in upper case
   * @param session caller session
   * @param packet inbound chat packet
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    session.send(
      Chat.of({ room: packet.room, text: packet.text.toUpperCase() }),
    )
  }

  /**
   * Doubles non-negative numbers and throws on negative input
   * @param _session caller session
   * @param packet inbound number packet
   */
  @on<Double>(Double)
  public double(_session: Session, packet: Double): Doubled {
    if (packet.value < 0) throw new Error('Negative is refused')

    return Doubled.of({ result: packet.value * 2 })
  }

  /**
   * Waits for the requested duration before replying
   * @param _session caller session
   * @param packet delay duration packet
   */
  @on<Delay>(Delay)
  public async delay(_session: Session, packet: Delay): Promise<Doubled> {
    await Bun.sleep(packet.ms)
    return Doubled.of({ result: packet.ms })
  }

  /**
   * Echoes rich binary packets back untouched
   * @param session caller session
   * @param packet inbound rich packet
   */
  @on<RichPacket>(RichPacket)
  public rich(session: Session, packet: RichPacket): void {
    session.send(packet)
  }

  /**
   * Echoes MessagePack blob packets back untouched
   * @param session caller session
   * @param packet inbound blob packet
   */
  @on<BlobPacket>(BlobPacket)
  public blob(session: Session, packet: BlobPacket): void {
    session.send(packet)
  }
}

/**
 * Shard state handed between two WebSocket servers
 */
type ShardPlayer = {
  /**
   * Player name
   */
  readonly name: string
}

/**
 * Shard server routes handling departures and arrivals
 * @class
 */
class ShardRoutes {
  /**
   * Shard index owning these routes
   */
  private readonly shard: number

  /**
   * Recorded arrival messages across shards
   */
  private readonly arrivals: string[]

  /**
   * @param shard shard index
   * @param arrivals shared log of landed players
   */
  public constructor(shard: number, arrivals: string[]) {
    this.shard = shard
    this.arrivals = arrivals
  }

  /**
   * Moves the session to another shard carrying player state
   * @param session caller session
   * @param packet target shard packet
   */
  @on<Travel>(Travel)
  public async travel(
    session: Session<ShardPlayer>,
    packet: Travel,
  ): Promise<void> {
    session.user = { name: 'aria' }
    await session.move(packet.shard)
  }

  /**
   * Claims an arriving player and sends confirmation chat
   * @param session new shard session
   */
  @when<Moved>(Moved)
  public landed(session: Session<ShardPlayer>): void {
    const name = session.user?.name ?? ''
    this.arrivals.push(`${String(this.shard)}:${name}`)
    session.send(
      Chat.of({
        room: this.shard,
        text: `landed:${name}`,
      }),
    )
  }
}

test('speaks JSON with handshake, validation, RPC, timeout and abort over WebSocket', async (): Promise<void> => {
  const serverProtocol = JsonProtocol.of({ role: 'server' })
    .add<Chat>('chat', Chat)
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .add<Delay>('delay', Delay)
    .versioned({ version: 2, oldest: 1, features: ['chat'] })
    .rpc()

  const server = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Silences test logs
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<TextFrameCodec>('json', serverProtocol.websocket())
        .addLast<PacketDispatcher>(
          'routes',
          PacketDispatcher.of().add<GameRoutes>(new GameRoutes()),
        )
    })
    .bind({ hostname: '127.0.0.1', port: 0 })

  const browserProtocol = BrowserProtocol.json()
    .add<Chat>('chat', Chat)
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .add<Delay>('delay', Delay)
    .rpc()

  expect<() => unknown>((): unknown =>
    browserProtocol.decode('{"type":"chat","room":1,"text":"hi","extra":1}'),
  ).toThrow(DecoderError)
  expect<() => unknown>((): unknown =>
    browserProtocol.encode(Chat.of({ room: 1, text: 'x'.repeat(200) })),
  ).toThrow(EncoderError)

  const stripProtocol = BrowserProtocol.json({
    unknownFields: 'strip',
  }).add<Chat>('chat', Chat)
  expect<unknown>(
    stripProtocol.decode('{"type":"chat","room":3,"text":"ok","extra":true}'),
  ).toEqual(Chat.of({ room: 3, text: 'ok' }))

  const handshakes: {
    readonly version: number
    readonly features: readonly string[]
  }[] = []
  const client = ProtocolClient.connect(
    `ws://127.0.0.1:${String(server.port)}`,
    {
      /**
       * Browser JSON wire
       */
      protocol: browserProtocol,
      /**
       * Disable reconnects for deterministic test teardown
       */
      reconnect: false,
      /**
       * Offer versions 1 and 2 with two features
       */
      handshake: { versions: [1, 2], features: ['chat', 'voice'] },
    },
  )

  client.onHandshake((version: number, features: readonly string[]): void => {
    handshakes.push({ version, features })
  })

  await client.ready
  expect<boolean>(client.connected).toBe(true)
  expect<number | null>(client.version).toBe(2)
  expect<boolean>(client.has('chat')).toBe(true)
  expect<boolean>(client.has('voice')).toBe(false)
  expect<number>(handshakes.length).toBe(1)

  const received: Chat[] = []
  const firstChat = Promise.withResolvers<Chat>()
  const unsubscribe = client.on<Chat>(Chat, (packet: Chat): void => {
    received.push(packet)
    firstChat.resolve(packet)
  })
  client.send(Chat.of({ room: 7, text: 'hello' }))
  expect<Chat>(await firstChat.promise).toEqual(
    Chat.of({ room: 7, text: 'HELLO' }),
  )

  unsubscribe()
  client.send(Chat.of({ room: 7, text: 'ignored' }))

  const reply = await client.ask<Doubled>(Double.of({ value: 21 }))
  expect<Doubled>(reply).toEqual(Doubled.of({ result: 42 }))
  expect<number>(received.length).toBe(1)

  const refusedError = await client
    .ask<Doubled>(Double.of({ value: -3 }))
    .catch((error: unknown): unknown => error)
  expect<string>(
    refusedError instanceof Error ? refusedError.message : '',
  ).toBe('Negative is refused')

  const timeoutError = await client
    .ask<Doubled>(Delay.of({ ms: 200 }), { timeout: 25 })
    .catch((error: unknown): unknown => error)
  expect<string>(
    timeoutError instanceof Error ? timeoutError.message : '',
  ).toBe('Request timed out')

  const controller = new AbortController()
  const aborted = client
    .ask<Doubled>(Delay.of({ ms: 200 }), {
      /**
       * Abort signal for cancellation check
       */
      signal: controller.signal,
    })
    .catch((error: unknown): unknown => error)
  controller.abort(new Error('Cancelled by caller'))
  const abortError = await aborted
  expect<string>(abortError instanceof Error ? abortError.message : '').toBe(
    'Cancelled by caller',
  )

  client.close()

  const refusedPackets: Refused[] = []
  const refusedClient = ProtocolClient.connect(
    `ws://127.0.0.1:${String(server.port)}`,
    {
      /**
       * Browser JSON wire for mismatched version check
       */
      protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
      /**
       * Disable reconnects
       */
      reconnect: false,
      /**
       * Incompatible version 9
       */
      handshake: { versions: [9] },
    },
  )
  refusedClient.on<Refused>(Refused, (packet: Refused): void => {
    refusedPackets.push(packet)
  })
  const versionError = await refusedClient.ready.catch(
    (error: unknown): unknown => error,
  )
  expect<string>(
    versionError instanceof Error ? versionError.message : '',
  ).toBe('Version is too new')
  expect<number>(refusedPackets.length).toBe(1)
  expect<number | undefined>(refusedPackets[0]?.newest).toBe(2)

  refusedClient.close()
  await server.close()
})

test('speaks Binary with all field kinds, handshake and RPC over WebSocket', async (): Promise<void> => {
  const serverProtocol = BinaryProtocol.of({
    length: 2,
    opcode: 1,
    endian: 'little',
    role: 'server',
  })
    .add<RichPacket>(1, RichPacket)
    .add<Double>(2, Double)
    .add<Doubled>(3, Doubled)
    .versioned({ version: 1, features: ['binary'] })
    .rpc()

  const server = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Silences test logs
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<BinaryFrameCodec>('binary', serverProtocol.websocket())
        .addLast<PacketDispatcher>(
          'routes',
          PacketDispatcher.of().add<GameRoutes>(new GameRoutes()),
        )
    })
    .bind({ hostname: '127.0.0.1', port: 0 })

  const browserProtocol = BrowserProtocol.binary({
    length: 2,
    opcode: 1,
    endian: 'little',
  })
    .add<RichPacket>(1, RichPacket)
    .add<Double>(2, Double)
    .add<Doubled>(3, Doubled)
    .rpc()

  const client = ProtocolClient.connect(
    `ws://127.0.0.1:${String(server.port)}`,
    {
      /**
       * Browser binary wire
       */
      protocol: browserProtocol,
      /**
       * Disable reconnects
       */
      reconnect: false,
      /**
       * Negotiate version 1 and binary feature
       */
      handshake: { versions: [1], features: ['binary'] },
    },
  )

  await client.ready
  expect<number | null>(client.version).toBe(1)
  expect<boolean>(client.has('binary')).toBe(true)

  const sample = RichPacket.of({
    small: -42,
    byte: 200,
    short: -12000,
    ushort: 50000,
    signed: -123456789,
    unsigned: 3000000000,
    single: 1.5,
    double: 3.141592653589793,
    quantized: 25,
    zigzag: -987654321,
    count: 1234567,
    bigSigned: -9007199254740993n,
    bigUnsigned: 18446744073709551615n,
    active: true,
    label: 'hello-world',
    fixedBytes: new Uint8Array([1, 2, 3, 4]),
    prefixedBytes: new Uint8Array([9, 8, 7]),
    id: '550e8400-e29b-41d4-a716-446655440000',
    flags: { admin: true, muted: false, ready: true },
    created: new Date('2026-01-15T12:30:00.000Z'),
    role: 'owner',
    tag: 'v1',
    scores: [10, 20, 30],
    badges: new Set<string>(['alpha', 'beta']),
    pair: [7, 'seven'],
    stats: new Map<string, number>([
      ['hp', 100],
      ['mp', 50],
    ]),
    either: 'choice-text',
    action: Slash.of({ damage: 250 }),
    note: 'optional-note',
    origin: Point.of({ x: -12, y: 34 }),
    meta: { nested: [1, true, 'ok'] },
    level: 5,
    scaled: 12.34,
    custom: 99,
  })

  const echoed = Promise.withResolvers<RichPacket>()
  client.on<RichPacket>(RichPacket, (packet: RichPacket): void => {
    echoed.resolve(packet)
  })
  client.send(sample)

  const got = await echoed.promise
  expect<number>(got.small).toBe(sample.small)
  expect<number>(got.byte).toBe(sample.byte)
  expect<number>(got.short).toBe(sample.short)
  expect<number>(got.ushort).toBe(sample.ushort)
  expect<number>(got.signed).toBe(sample.signed)
  expect<number>(got.unsigned).toBe(sample.unsigned)
  expect<number>(got.single).toBeCloseTo(sample.single, 5)
  expect<number>(got.double).toBe(sample.double)
  expect<number>(got.quantized).toBeCloseTo(sample.quantized, 2)
  expect<number>(got.zigzag).toBe(sample.zigzag)
  expect<number>(got.count).toBe(sample.count)
  expect<bigint>(got.bigSigned).toBe(sample.bigSigned)
  expect<bigint>(got.bigUnsigned).toBe(sample.bigUnsigned)
  expect<boolean>(got.active).toBe(true)
  expect<string>(got.label).toBe('hello-world')
  expect<Uint8Array>(got.fixedBytes).toEqual(sample.fixedBytes)
  expect<Uint8Array>(got.prefixedBytes).toEqual(sample.prefixedBytes)
  expect<string>(got.id).toBe(sample.id)
  expect<Record<string, boolean>>(got.flags).toEqual(sample.flags)
  expect<number>(got.created.getTime()).toBe(sample.created.getTime())
  expect<string>(got.role).toBe('owner')
  expect<string>(got.tag).toBe('v1')
  expect<readonly number[]>(got.scores).toEqual([10, 20, 30])
  expect<ReadonlySet<string>>(got.badges).toEqual(
    new Set<string>(['alpha', 'beta']),
  )
  expect<readonly [number, string]>(got.pair).toEqual([7, 'seven'])
  expect<ReadonlyMap<string, number>>(got.stats).toEqual(sample.stats)
  expect<number | string>(got.either).toBe('choice-text')
  expect<unknown>(got.action).toEqual(Slash.of({ damage: 250 }))
  expect<string | null>(got.note).toBe('optional-note')
  expect<Point>(got.origin).toEqual(Point.of({ x: -12, y: 34 }))
  expect<unknown>(got.meta).toEqual({ nested: [1, true, 'ok'] })
  expect<number>(got.level).toBe(5)
  expect<number>(got.scaled).toBeCloseTo(12.34, 2)
  expect<number>(got.custom).toBe(99)

  const rpcReply = await client.ask<Doubled>(Double.of({ value: 50 }))
  expect<Doubled>(rpcReply).toEqual(Doubled.of({ result: 100 }))

  client.close()
  await server.close()
})

test('speaks MessagePack packets and RPC over WebSocket and rejects extensions', async (): Promise<void> => {
  const serverProtocol = MessagePackProtocol.of({ role: 'server' })
    .add<BlobPacket>('blob', BlobPacket)
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .rpc()

  const server = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Silences test logs
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<MessagePackFrameCodec>('msgpack', serverProtocol.websocket())
        .addLast<PacketDispatcher>(
          'routes',
          PacketDispatcher.of().add<GameRoutes>(new GameRoutes()),
        )
    })
    .bind({ hostname: '127.0.0.1', port: 0 })

  const browserProtocol = BrowserProtocol.msgpack()
    .add<BlobPacket>('blob', BlobPacket)
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .rpc()

  expect<() => unknown>((): unknown =>
    browserProtocol.decode(new Uint8Array([0xd4, 0x01, 0x00])),
  ).toThrow(DecoderError)

  const client = ProtocolClient.connect(
    `ws://127.0.0.1:${String(server.port)}`,
    {
      /**
       * Browser MessagePack wire
       */
      protocol: browserProtocol,
      /**
       * Disable reconnects
       */
      reconnect: false,
    },
  )

  await client.ready

  const outbound = BlobPacket.of({
    id: 9007199254740995n,
    payload: new Uint8Array([10, 20, 30, 40]),
    origin: Point.of({ x: 3, y: -9 }),
    tags: ['alpha', 'omega'],
  })
  const received = Promise.withResolvers<BlobPacket>()
  client.on<BlobPacket>(BlobPacket, (packet: BlobPacket): void => {
    received.resolve(packet)
  })
  client.send(outbound)

  const got = await received.promise
  expect<bigint>(got.id).toBe(outbound.id)
  expect<Uint8Array>(got.payload).toEqual(outbound.payload)
  expect<Point>(got.origin).toEqual(outbound.origin)
  expect<readonly string[]>(got.tags).toEqual(outbound.tags)

  const rpcReply = await client.ask<Doubled>(Double.of({ value: 33 }))
  expect<Doubled>(rpcReply).toEqual(Doubled.of({ result: 66 }))

  client.close()
  await server.close()
})

test('reconnects automatically after server drops the connection', async (): Promise<void> => {
  const serverProtocol = JsonProtocol.of({ role: 'server' }).add<Chat>(
    'chat',
    Chat,
  )
  const channels: WebSocketChannel[] = []

  const server = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Silences test logs
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channels.push(channel)
      channel.pipeline
        .addLast<TextFrameCodec>('json', serverProtocol.websocket())
        .addLast<PacketDispatcher>(
          'routes',
          PacketDispatcher.of().add<GameRoutes>(new GameRoutes()),
        )
    })
    .bind({ hostname: '127.0.0.1', port: 0 })

  const client = ProtocolClient.connect(
    `ws://127.0.0.1:${String(server.port)}`,
    {
      /**
       * Browser JSON wire
       */
      protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
      /**
       * Quick reconnect backoff
       */
      reconnect: { enabled: true, initialDelay: 25, maxDelay: 100 },
    },
  )

  let opens = 0
  let closes = 0
  const reopened = Promise.withResolvers<undefined>()
  client.onOpen((): void => {
    opens += 1
    if (opens === 2) reopened.resolve(undefined)
  })
  client.onClose((): void => {
    closes += 1
  })

  await client.ready
  expect<number>(opens).toBe(1)

  void channels[0]?.close()
  await reopened.promise
  expect<number>(closes).toBeGreaterThanOrEqual(1)
  expect<boolean>(client.connected).toBe(true)

  const echoed = Promise.withResolvers<Chat>()
  client.on<Chat>(Chat, (packet: Chat): void => {
    echoed.resolve(packet)
  })
  client.send(Chat.of({ room: 9, text: 'back' }))
  expect<Chat>(await echoed.promise).toEqual(Chat.of({ room: 9, text: 'BACK' }))

  client.close()
  await server.close()
})

test('follows Move handoff to a second WebSocket server and presents Arrive', async (): Promise<void> => {
  const arrivals: string[] = []
  const base = await new TestPorts().take()
  const peers = [
    { hostname: '127.0.0.1', port: base },
    { hostname: '127.0.0.1', port: base + 1 },
  ]
  const linkA = await ShardLink.open({ id: 0, peers })
  const linkB = await ShardLink.open({ id: 1, peers })
  const shards = new ShardMap({ count: 2, port: base + 10 })

  const protocolA = JsonProtocol.of({ role: 'server' })
    .add<Chat>('chat', Chat)
    .add<Travel>('travel', Travel)
    .versioned({ version: 1 })
    .sharded({ link: linkA, shards, host: '127.0.0.1' })
  const protocolB = JsonProtocol.of({ role: 'server' })
    .add<Chat>('chat', Chat)
    .add<Travel>('travel', Travel)
    .versioned({ version: 1 })
    .sharded({ link: linkB, shards, host: '127.0.0.1' })

  const serverA = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Silences test logs
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<TextFrameCodec>('json', protocolA.websocket())
        .addLast<PacketDispatcher<ShardPlayer>>(
          'routes',
          PacketDispatcher.of<ShardPlayer>().add<ShardRoutes>(
            new ShardRoutes(0, arrivals),
          ),
        )
    })
    .bind({ hostname: '127.0.0.1', port: shards.portOf(0) })

  const serverB = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Silences test logs
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<TextFrameCodec>('json', protocolB.websocket())
        .addLast<PacketDispatcher<ShardPlayer>>(
          'routes',
          PacketDispatcher.of<ShardPlayer>().add<ShardRoutes>(
            new ShardRoutes(1, arrivals),
          ),
        )
    })
    .bind({ hostname: '127.0.0.1', port: shards.portOf(1) })

  const moves: Move[] = []
  const landed = Promise.withResolvers<Chat>()
  const client = ProtocolClient.connect(
    `ws://127.0.0.1:${String(serverA.port)}`,
    {
      /**
       * Browser JSON wire with handoff enabled
       */
      protocol: BrowserProtocol.json()
        .add<Chat>('chat', Chat)
        .add<Travel>('travel', Travel)
        .sharded(),
      /**
       * Handshake version matching both shards
       */
      handshake: { versions: [1] },
      /**
       * Maps Move host and port into target WebSocket URL
       */
      resolveShardUrl: (host: string, port: number): string =>
        `ws://${host}:${String(port)}`,
    },
  )

  try {
    client.on<Move>(Move, (packet: Move): void => {
      moves.push(packet)
    })
    client.on<Chat>(Chat, (packet: Chat): void => {
      landed.resolve(packet)
    })

    await client.ready
    client.send(Travel.of({ shard: 1 }))

    const confirmation = await landed.promise
    expect<Chat>(confirmation).toEqual(
      Chat.of({ room: 1, text: 'landed:aria' }),
    )
    expect<number>(moves.length).toBe(1)
    expect<number | undefined>(moves[0]?.port).toBe(serverB.port)
    expect<string[]>(arrivals).toEqual(['1:aria'])
  } finally {
    client.close()
    await Promise.all([
      serverA.close(),
      serverB.close(),
      linkA.close(),
      linkB.close(),
    ])
  }
})

/**
 * Recorded close call on a fake browser socket
 */
type FakeClose = {
  /**
   * Status code passed to close, or undefined
   */
  readonly code: number | undefined

  /**
   * Reason text passed to close, or undefined
   */
  readonly reason: string | undefined
}

/**
 * In-memory WebSocket double for deterministic client lifecycle tests
 * @class
 */
class FakeSocket implements BrowserSocket {
  /**
   * Target URL passed to the constructor
   */
  public readonly url: string

  /**
   * Sent payloads in order
   */
  public readonly sent: (string | Uint8Array)[]

  /**
   * Close calls recorded on this socket
   */
  public readonly closes: FakeClose[]

  /**
   * Binary payload mode configured by the client
   */
  public binaryType: string

  /**
   * Simulated socket readyState
   */
  public readyState: number

  /**
   * Open handler attached by the client
   */
  public onopen: ((event: never) => void) | null

  /**
   * Message handler attached by the client
   */
  public onmessage: ((event: never) => void) | null

  /**
   * Error handler attached by the client
   */
  public onerror: ((event: never) => void) | null

  /**
   * Close handler attached by the client
   */
  public onclose: ((event: never) => void) | null

  /**
   * Optional error thrown from send
   */
  public sendError: Error | null

  /**
   * @param url target WebSocket URL
   */
  public constructor(url: string) {
    this.url = url
    this.sent = []
    this.closes = []
    this.binaryType = 'blob'
    this.readyState = 0
    this.onopen = null
    this.onmessage = null
    this.onerror = null
    this.onclose = null
    this.sendError = null
  }

  /**
   * Records an outbound payload or throws the configured send error
   * @param data encoded wire payload
   */
  public send(data: string | Uint8Array): void {
    if (this.sendError !== null) throw this.sendError

    this.sent.push(data)
  }

  /**
   * Records a close invocation and marks the socket closed
   * @param code optional close status code
   * @param reason optional close reason
   */
  public close(code?: number, reason?: string): void {
    this.readyState = 3
    if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999))
      throw new Error('Close code is invalid')

    this.closes.push({ code, reason })
  }

  /**
   * Fires the open callback
   */
  public triggerOpen(): void {
    this.readyState = 1
    const handler = this.onopen as (() => void) | null
    if (handler !== null) handler()
  }

  /**
   * Fires the message callback with a payload
   * @param data inbound message payload
   */
  public triggerMessage(data: unknown): void {
    const handler = this.onmessage as
      ((event: BrowserMessageEvent) => void) | null
    if (handler !== null) handler({ data })
  }

  /**
   * Fires the close callback
   * @param code close status code
   * @param reason close reason
   */
  public triggerClose(code: number, reason = ''): void {
    this.readyState = 3
    const handler = this.onclose as ((event: BrowserCloseEvent) => void) | null
    if (handler !== null) handler({ code, reason })
  }
}

/**
 * Packet holding nested binary containers for single-pass writer checks
 * @class
 */
class NestedContainers extends Packet.of({
  groups: Field.list<ReadonlyMap<string, readonly number[]>>(
    Field.map<string, readonly number[]>(
      Field.string({ max: 16 }),
      Field.list<number>(Field.uint16(), { max: 8 }),
      { max: 8 },
    ),
    { max: 8 },
  ),
  optionalTuple: Field.optional<readonly [number, ReadonlySet<string>]>(
    Field.tuple<[NumberField, ReturnType<typeof Field.set<string>>]>([
      Field.uint8(),
      Field.set<string>(Field.string({ max: 16 }), { max: 4 }),
    ]),
  ),
}) {}

/**
 * Packet carrying a large string for scratch buffer shrink checks
 * @class
 */
class BigPayload extends Packet.of({
  text: Field.string({ prefix: 4, max: 200_000 }),
}) {}

test.skipIf(!('bun' in process.versions))(
  'bundles cleanly for browser targets with zero Node or Bun imports',
  async (): Promise<void> => {
    const entries = [
      {
        /**
         * Combined browser bundle
         */
        path: '../../src/browser/index.ts',
        /**
         * Forbidden symbol names
         */
        forbidden: ['SchemaDescriber'],
      },
      {
        /**
         * Binary-only browser bundle
         */
        path: '../../src/browser/binary/index.ts',
        /**
         * Forbidden symbol names
         */
        forbidden: [
          'SchemaDescriber',
          'TreeShape',
          'BrowserJsonProtocol',
          'BrowserMessagePackProtocol',
        ],
      },
      {
        /**
         * JSON-only browser bundle
         */
        path: '../../src/browser/json/index.ts',
        /**
         * Forbidden symbol names
         */
        forbidden: [
          'SchemaDescriber',
          'BrowserBinaryProtocol',
          'BrowserMessagePackProtocol',
        ],
      },
      {
        /**
         * MessagePack-only browser bundle
         */
        path: '../../src/browser/msgpack/index.ts',
        /**
         * Forbidden symbol names
         */
        forbidden: [
          'SchemaDescriber',
          'BrowserBinaryProtocol',
          'BrowserJsonProtocol',
        ],
      },
    ]

    for (const target of entries) {
      const entry = new URL(target.path, import.meta.url).pathname
      const result = await Bun.build({
        /**
         * Browser SDK entry point
         */
        entrypoints: [entry],
        /**
         * Target browser runtime
         */
        target: 'browser',
      })

      expect<boolean>(result.success).toBe(true)
      expect<number>(result.logs.length).toBe(0)
      expect<number>(result.outputs.length).toBeGreaterThan(0)

      const exported = (await import(entry)) as Record<string, unknown>
      expect(exported).toHaveProperty('Entity')
      expect(exported).toHaveProperty('EntitySmoother')
      expect(exported).toHaveProperty('EntityPredictor')

      const output = result.outputs[0]
      if (output === undefined) throw new Error('Bundle output is missing')

      const code = await output.text()
      expect<boolean>(/\bnode:/.test(code)).toBe(false)
      expect<boolean>(/['"]bun['"]/.test(code)).toBe(false)
      expect<boolean>(/\bBuffer\b/.test(code)).toBe(false)
      expect<boolean>(/\brequire\(/.test(code)).toBe(false)

      for (const symbol of target.forbidden) {
        expect<boolean>(code.includes(symbol)).toBe(false)
      }
    }
  },
)

test('rejects invalid URLs, shard redirects, TLS downgrades, bad options and malformed frames', (): void => {
  const sockets: FakeSocket[] = []
  const factory: BrowserSocketConstructor = class extends FakeSocket {
    /**
     * @param url target WebSocket URL
     */
    public constructor(url: string) {
      super(url)
      sockets.push(this)
    }
  }

  for (const badUrl of [
    '',
    'http://127.0.0.1:4000',
    'javascript:alert(1)',
    'not a url',
  ]) {
    expect<() => ProtocolClient>((): ProtocolClient =>
      ProtocolClient.connect(badUrl, {
        /**
         * Minimal JSON protocol
         */
        protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
        /**
         * Fake socket factory
         */
        webSocket: factory,
      }),
    ).toThrow('URL is invalid')
  }

  expect<() => ProtocolClient>((): ProtocolClient =>
    ProtocolClient.connect('ws://127.0.0.1:4000', {
      /**
       * Minimal JSON protocol
       */
      protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
      /**
       * Non-contiguous version list
       */
      handshake: { versions: [1, 3] },
      /**
       * Fake socket factory
       */
      webSocket: factory,
    }),
  ).toThrow('Versions must be contiguous')

  for (const badBody of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect<() => unknown>((): unknown =>
      BrowserProtocol.json().enableRpc({ maxBody: badBody }),
    ).toThrow('RPC body limit is invalid')
    expect<() => unknown>((): unknown =>
      BrowserProtocol.binary({ length: 2, opcode: 1 }).enableRpc({
        maxBody: badBody,
      }),
    ).toThrow('RPC body limit is invalid')
    expect<() => unknown>((): unknown =>
      BrowserProtocol.msgpack().enableRpc({ maxBody: badBody }),
    ).toThrow('RPC body limit is invalid')
  }

  const moveProtocol = BrowserProtocol.json()
    .add<Chat>('chat', Chat)
    .enableHandoff()
  const errors: string[] = []
  const client = ProtocolClient.connect('wss://127.0.0.1:4000/game', {
    /**
     * JSON protocol with handoff enabled
     */
    protocol: moveProtocol,
    /**
     * Disable automatic reconnects
     */
    reconnect: false,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  client.onError((error: Error): void => {
    errors.push(error.message)
  })

  const firstSocket = sockets[0]
  if (firstSocket === undefined) throw new Error('Socket was not created')
  expect<string>(firstSocket.binaryType).toBe('arraybuffer')
  firstSocket.triggerOpen()

  firstSocket.triggerMessage(new Uint8Array([1, 2, 3]).buffer)
  expect<string | undefined>(errors.at(-1)).toBe('Message is not text')

  for (const badMove of [
    '{"type":"_move","host":"127.0.0.1","port":0,"token":"t1"}',
    '{"type":"_move","host":"evil.example.com","port":4001,"token":"t2"}',
    '{"type":"_move","host":"127.0.0.1/evil","port":4001,"token":"t3"}',
    '{"type":"_move","host":"user@127.0.0.1","port":4001,"token":"t4"}',
    '{"type":"_move","host":"127.0.0.1:9999","port":4001,"token":"t5"}',
  ]) {
    firstSocket.triggerMessage(badMove)
  }

  expect<number>(sockets.length).toBe(1)
  expect<string[]>(errors.slice(-5)).toEqual([
    'Shard port is invalid',
    'Shard host is refused',
    'Shard host is invalid',
    'Shard host is invalid',
    'Shard host is invalid',
  ])
  client.close()

  sockets.length = 0
  const ipv6Errors: string[] = []
  const ipv6Client = ProtocolClient.connect('wss://[::1]:4000/game', {
    /**
     * JSON protocol with handoff enabled
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  ipv6Client.onError((error: Error): void => {
    ipv6Errors.push(error.message)
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"::1","port":4002,"token":"t6"}',
  )
  expect<string[]>(ipv6Errors).toEqual([])
  expect<string | undefined>(sockets[1]?.url).toBe('wss://[::1]:4002/game')
  ipv6Client.close()

  sockets.length = 0
  const downgradeErrors: string[] = []
  const downgradeClient = ProtocolClient.connect('wss://127.0.0.1:4000/game', {
    /**
     * JSON protocol with handoff enabled
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Attempts downgrade from wss to ws
     */
    resolveShardUrl: (host: string, port: number): string =>
      `ws://${host}:${String(port)}`,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  downgradeClient.onError((error: Error): void => {
    downgradeErrors.push(error.message)
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"127.0.0.1","port":4003,"token":"t7"}',
  )
  expect<number>(sockets.length).toBe(1)
  expect<string[]>(downgradeErrors).toEqual(['Shard URL downgrade is refused'])
  downgradeClient.close()

  sockets.length = 0
  const schemeErrors: string[] = []
  const schemeClient = ProtocolClient.connect('wss://127.0.0.1:4000/game', {
    /**
     * JSON protocol with handoff enabled
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Returns an invalid HTTP scheme
     */
    resolveShardUrl: (host: string, port: number): string =>
      `https://${host}:${String(port)}`,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  schemeClient.onError((error: Error): void => {
    schemeErrors.push(error.message)
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"127.0.0.1","port":4003,"token":"t8"}',
  )
  expect<number>(sockets.length).toBe(1)
  expect<string[]>(schemeErrors).toEqual(['Shard URL is invalid'])
  schemeClient.close()

  sockets.length = 0
  const allowedCrossHost = ProtocolClient.connect('wss://127.0.0.1:4000/game', {
    /**
     * JSON protocol with handoff enabled
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Permits cross-host default moves
     */
    allowCrossHostMove: true,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"shard2.example.com","port":4004,"token":"t9"}',
  )
  expect<string | undefined>(sockets[1]?.url).toBe(
    'wss://shard2.example.com:4004/game',
  )
  allowedCrossHost.close()

  const tinyJson = BrowserProtocol.json({ maxFrameLength: 32 }).add<Chat>(
    'chat',
    Chat,
  )
  expect<() => unknown>((): unknown =>
    tinyJson.encode(Chat.of({ room: 1, text: 'a'.repeat(100) })),
  ).toThrow('Frame is too large')
  expect<() => unknown>((): unknown =>
    tinyJson.decode(
      '{"type":"chat","room":1,"text":"' + 'a'.repeat(100) + '"}',
    ),
  ).toThrow('Frame is too large')
  expect<() => unknown>((): unknown =>
    tinyJson.decode(new Uint8Array([0xff, 0xfe])),
  ).toThrow('Text is invalid')
  expect<() => unknown>((): unknown =>
    tinyJson.decodeInner(new Uint8Array([0xff, 0xfe, 0x0a])),
  ).toThrow('Text is invalid')

  const tinyMsgpackWriter = new BrowserMessagePackWriter(16)
  expect<() => unknown>((): unknown =>
    tinyMsgpackWriter.write('a'.repeat(100)),
  ).toThrow('Frame is too large')

  const binaryReader = new BrowserBinaryReader('big')
  expect<() => void>((): void => {
    binaryReader.begin(new Uint8Array(4), -1, 2)
  }).toThrow(DecoderError)
  expect<() => void>((): void => {
    binaryReader.begin(new Uint8Array(4), 3, 2)
  }).toThrow(DecoderError)
  expect<() => void>((): void => {
    binaryReader.begin(new Uint8Array(4), 0, 5)
  }).toThrow(DecoderError)
  expect<() => void>((): void => {
    binaryReader.begin(new Uint8Array(4), 0.5, 2)
  }).toThrow(DecoderError)

  binaryReader.begin(new Uint8Array([0, 2, 0xff, 0xfe]), 0, 4)
  expect<() => unknown>((): unknown => binaryReader.string(2)).toThrow(
    'Text is invalid',
  )
  binaryReader.begin(new Uint8Array(4), 0, 4)
  expect<() => unknown>((): unknown => binaryReader.bytes(Number.NaN)).toThrow(
    DecoderError,
  )
  expect<() => void>((): void => {
    binaryReader.narrow(Number.NaN)
  }).toThrow(DecoderError)

  const msgpackReader = new BrowserMessagePackReader()
  expect<() => unknown>((): unknown =>
    msgpackReader.readRange(new Uint8Array(4), -1, 2),
  ).toThrow(DecoderError)
  expect<() => unknown>((): unknown =>
    msgpackReader.readRange(new Uint8Array(4), 3, 2),
  ).toThrow(DecoderError)
  expect<() => unknown>((): unknown =>
    msgpackReader.readRange(new Uint8Array(4), 0, 5),
  ).toThrow(DecoderError)
  expect<() => unknown>((): unknown =>
    msgpackReader.read(new Uint8Array([0xa2, 0xff, 0xfe])),
  ).toThrow('Text is invalid')
})

test('handles handshake decode errors, re-entrant listeners and reconnect failures cleanly', async (): Promise<void> => {
  const sockets: FakeSocket[] = []
  let failOnConstruct = false
  const factory: BrowserSocketConstructor = class extends FakeSocket {
    /**
     * @param url target WebSocket URL
     */
    public constructor(url: string) {
      if (failOnConstruct) throw new Error('SecurityError')

      super(url)
      sockets.push(this)
    }
  }

  const corruptClient = ProtocolClient.connect('ws://127.0.0.1:4000', {
    /**
     * JSON protocol
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Requires handshake before ready
     */
    handshake: { versions: [1] },
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  const corruptReady = corruptClient.ready.catch(
    (error: unknown): unknown => error,
  )
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage('{not-json')
  const corruptError = await corruptReady
  expect<boolean>(corruptError instanceof DecoderError).toBe(true)
  expect<number | undefined>(sockets[0]?.closes[0]?.code).toBe(4002)
  expect((): void => {
    corruptClient.close(5)
  }).toThrow('Close code is invalid')
  expect<number | undefined>(sockets[0]?.closes.length).toBe(2)

  const leaving = ProtocolClient.connect('ws://127.0.0.1:4000', {
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
    webSocket: factory,
  })
  leaving.close(1001, 'bye')
  expect(sockets.at(-1)?.closes).toEqual([{ code: 4001, reason: 'bye' }])

  const nameless = ProtocolClient.connect('ws://127.0.0.1:4000', {
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).resumable(),
    reconnect: false,
    webSocket: factory,
  })
  const problems: string[] = []
  nameless.onError((error: Error): void => {
    problems.push(error.message)
  })
  const reply = JsonProtocol.of({ role: 'server' })
    .resumable()
    .encode(Resumed.of({ token: '', known: false, marks: [] }))
  sockets.at(-1)?.triggerOpen()
  sockets.at(-1)?.triggerMessage(new TextDecoder().decode(reply ?? undefined))
  expect(problems).toEqual(['Session is lost'])
  nameless.close()

  sockets.length = 0
  let handshakesFired = 0
  const closeOnOpen = ProtocolClient.connect('ws://127.0.0.1:4000', {
    /**
     * JSON protocol
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Requires handshake
     */
    handshake: { versions: [1] },
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  closeOnOpen.onOpen((): void => {
    closeOnOpen.close()
  })
  closeOnOpen.onHandshake((): void => {
    handshakesFired += 1
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage('{"type":"_welcome","version":1,"features":[]}')
  expect<number>(handshakesFired).toBe(0)

  sockets.length = 0
  let sendDuringMoveThrew = false
  const closeOnMove = ProtocolClient.connect('ws://127.0.0.1:4000', {
    /**
     * JSON protocol with handoff
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  closeOnMove.on<Move>(Move, (): void => {
    try {
      closeOnMove.send(Chat.of({ room: 1, text: 'late' }))
    } catch {
      sendDuringMoveThrew = true
    }

    closeOnMove.close()
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"127.0.0.1","port":4001,"token":"tk"}',
  )
  expect<boolean>(sendDuringMoveThrew).toBe(true)
  expect<number>(sockets.length).toBe(1)

  sockets.length = 0
  let arriveOpens = 0
  const arriveErrors: string[] = []
  const arriveFailClient = ProtocolClient.connect('ws://127.0.0.1:4000', {
    /**
     * JSON protocol with handoff
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  arriveFailClient.onOpen((): void => {
    arriveOpens += 1
  })
  arriveFailClient.onError((error: Error): void => {
    arriveErrors.push(error.message)
  })
  sockets[0]?.triggerOpen()
  expect<number>(arriveOpens).toBe(1)
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"127.0.0.1","port":4001,"token":"tk"}',
  )
  const movedSocket = sockets[1]
  if (movedSocket === undefined) throw new Error('Moved socket was not created')
  movedSocket.sendError = new Error('Send boom')
  movedSocket.triggerOpen()
  expect<boolean>(arriveFailClient.connected).toBe(false)
  expect<number>(arriveOpens).toBe(1)
  expect<string[]>(arriveErrors).toEqual(['Send boom'])
  expect<number | undefined>(movedSocket.closes[0]?.code).toBe(4002)
  arriveFailClient.close()

  sockets.length = 0
  let refusedErrors = 0
  const closeOnRefused = ProtocolClient.connect('ws://127.0.0.1:4000', {
    /**
     * JSON protocol
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Handshake versions
     */
    handshake: { versions: [1] },
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  closeOnRefused.on<Refused>(Refused, (): void => {
    closeOnRefused.close()
  })
  closeOnRefused.onError((): void => {
    refusedErrors += 1
  })
  sockets[0]?.triggerOpen()
  sockets[0]?.triggerMessage(
    '{"type":"_refused","reason":"old","oldest":2,"newest":3}',
  )
  expect<number>(refusedErrors).toBe(0)

  sockets.length = 0
  const reconnectErrors: string[] = []
  const reconnectClient = ProtocolClient.connect('ws://127.0.0.1:4000', {
    /**
     * JSON protocol
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat),
    /**
     * Zero initial delay with single attempt
     */
    reconnect: {
      enabled: true,
      initialDelay: 0,
      maxDelay: 100,
      maxAttempts: 1,
    },
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  reconnectClient.onError((error: Error): void => {
    reconnectErrors.push(error.message)
  })
  const reconnectReady = reconnectClient.ready.catch(
    (error: unknown): unknown => error,
  )
  failOnConstruct = true
  sockets[0]?.triggerClose(1006, 'drop')
  const constructError = await reconnectReady
  failOnConstruct = false
  expect<string>(
    constructError instanceof Error ? constructError.message : '',
  ).toBe('SecurityError')
  expect<string[]>(reconnectErrors).toEqual(['SecurityError'])
  reconnectClient.close()
})

test('works under strict CSP, without native base64, and handles nested containers and scratch caps', async (): Promise<void> => {
  const binaryContainers = BrowserProtocol.binary({
    length: 2,
    opcode: 1,
  }).add<NestedContainers>(1, NestedContainers)

  const nestedSample = NestedContainers.of({
    groups: [
      new Map<string, readonly number[]>([
        ['a', [1, 2, 3]],
        ['b', [4]],
      ]),
    ],
    optionalTuple: [7, new Set<string>(['x', 'y'])],
  })
  expect<object>(
    binaryContainers.decode(binaryContainers.encode(nestedSample)),
  ).toEqual(nestedSample)

  expect<() => unknown>((): unknown =>
    binaryContainers.encode(
      NestedContainers.of({
        groups: [new Map<string, readonly number[]>([['__proto__', [1]]])],
        optionalTuple: null,
      }),
    ),
  ).toThrow(EncoderError)

  const bigBinary = BrowserProtocol.binary({
    length: 4,
    opcode: 1,
    maxFrameLength: 200_000,
  }).add<BigPayload>(1, BigPayload)
  const bigMsgpack = BrowserProtocol.msgpack({
    maxFrameLength: 200_000,
  }).add<BigPayload>('big', BigPayload)
  const large = BigPayload.of({ text: 'z'.repeat(80_000) })
  const small = BigPayload.of({ text: 'ok' })

  expect<object>(bigBinary.decode(bigBinary.encode(large))).toEqual(large)
  expect<object>(bigBinary.decode(bigBinary.encode(small))).toEqual(small)
  expect<object>(bigMsgpack.decode(bigMsgpack.encode(large))).toEqual(large)
  expect<object>(bigMsgpack.decode(bigMsgpack.encode(small))).toEqual(small)

  expect<typeof BrowserProtocol>(RootBrowserProtocol).toBe(BrowserProtocol)
  expect<typeof BrowserJsonProtocol>(RootBrowserJsonProtocol).toBe(
    BrowserJsonProtocol,
  )
  expect<typeof BrowserBinaryProtocol>(RootBrowserBinaryProtocol).toBe(
    BrowserBinaryProtocol,
  )
  expect<typeof BrowserMessagePackProtocol>(
    RootBrowserMessagePackProtocol,
  ).toBe(BrowserMessagePackProtocol)
  expect<unknown>(Object.getPrototypeOf(RootProtocolClient) as unknown).toBe(
    Object.getPrototypeOf(ProtocolClient) as unknown,
  )

  const browserEntry = new URL('../../src/browser/index.ts', import.meta.url)
    .pathname
  const compiledEntry = new URL('../../src/compiled/index.ts', import.meta.url)
    .pathname
  const script = [
    "Object.defineProperty(Uint8Array, 'fromBase64', { value: undefined, configurable: true })",
    "Object.defineProperty(Uint8Array.prototype, 'toBase64', { value: undefined, configurable: true })",
    "const Blocked = function () { throw new EvalError('Blocked by CSP') }",
    "Object.defineProperty(globalThis, 'Function', { value: Blocked, configurable: true })",
    `const browser = await import(${JSON.stringify(browserEntry)})`,
    `const { Compiled } = await import(${JSON.stringify(compiledEntry)})`,
    'if (Compiled.supported()) throw new Error("Expected CSP fallback")',
    'const { BrowserProtocol, DecoderError, Field, Packet } = browser',
    'class Envelope extends Packet.of({',
    '  payload: Field.bytes({ max: 64 }),',
    "  flags: Field.flags(['alpha', 'beta']),",
    '  count: Field.default(Field.uint16(), 3),',
    '  note: Field.optional(Field.string({ max: 32 })),',
    '}) {}',
    'const json = BrowserProtocol.json().add("env", Envelope)',
    'const binary = BrowserProtocol.binary({ length: 2, opcode: 1 }).add(1, Envelope)',
    'const msgpack = BrowserProtocol.msgpack().add("env", Envelope)',
    'const sample = Envelope.of({ payload: new Uint8Array([0, 1, 2, 253, 254, 255]), flags: { alpha: true, beta: false }, note: "hi" })',
    'const fromJson = json.decode(json.encode(sample))',
    'const fromBinary = binary.decode(binary.encode(sample))',
    'const fromMsgpack = msgpack.decode(msgpack.encode(sample))',
    'if (fromJson.count !== 3 || fromJson.payload.length !== 6 || fromJson.payload[5] !== 255 || !fromJson.flags.alpha || fromJson.flags.beta) throw new Error("JSON roundtrip failed")',
    'if (fromBinary.count !== 3 || fromBinary.payload[5] !== 255 || !fromBinary.flags.alpha) throw new Error("Binary roundtrip failed")',
    'if (fromMsgpack.count !== 3 || fromMsgpack.payload[5] !== 255 || !fromMsgpack.flags.alpha) throw new Error("MessagePack roundtrip failed")',
    'for (const bad of ["abc", "====", "A===", "QU!D"]) {',
    '  let failed = false',
    '  try { json.decode(JSON.stringify({ type: "env", payload: bad, flags: { alpha: true, beta: false }, count: 1 })) } catch (error) { failed = error instanceof DecoderError }',
    '  if (!failed) throw new Error("Bad base64 was accepted: " + bad)',
    '}',
  ].join('\n')

  const process = Bun.spawn([globalThis.process.execPath, '-e', script], {
    /**
     * Capture stderr for diagnostic failures
     */
    stderr: 'pipe',
  })
  const exitCode = await process.exited
  const stderr = await new Response(process.stderr).text()
  expect<string>(stderr).toBe('')
  expect<number>(exitCode).toBe(0)
})

test('guards custom shard resolvers, repeated unsubscribes, flags and trusted types', async (): Promise<void> => {
  const sockets: FakeSocket[] = []
  const factory: BrowserSocketConstructor = class extends FakeSocket {
    /**
     * @param url target WebSocket URL
     */
    public constructor(url: string) {
      super(url)
      sockets.push(this)
    }
  }

  let resolverCalls = 0
  let resolvedUrl = 'wss://user:pass@127.0.0.1:4003/game'
  const shardErrors: string[] = []
  const shardClient = ProtocolClient.connect('wss://127.0.0.1:4000/game', {
    /**
     * JSON protocol with handoff enabled
     */
    protocol: BrowserProtocol.json().add<Chat>('chat', Chat).enableHandoff(),
    /**
     * Disable reconnects
     */
    reconnect: false,
    /**
     * Returns controlled shard URLs
     */
    resolveShardUrl: (): string => {
      resolverCalls += 1
      return resolvedUrl
    },
    /**
     * Fake socket factory
     */
    webSocket: factory,
  })
  shardClient.onError((error: Error): void => {
    shardErrors.push(error.message)
  })
  sockets[0]?.triggerOpen()

  for (const injected of [
    '{"type":"_move","host":"evil.example/path","port":4001,"token":"t1"}',
    '{"type":"_move","host":"user@127.0.0.1","port":4001,"token":"t2"}',
    '{"type":"_move","host":"127.0.0.1\\r\\n","port":4001,"token":"t3"}',
  ]) {
    sockets[0]?.triggerMessage(injected)
  }

  expect<number>(resolverCalls).toBe(0)

  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"127.0.0.1","port":4003,"token":"t4"}',
  )
  resolvedUrl = 'wss://127.0.0.1:4003/game#frag'
  sockets[0]?.triggerMessage(
    '{"type":"_move","host":"127.0.0.1","port":4003,"token":"t5"}',
  )
  expect<number>(resolverCalls).toBe(2)
  expect<number>(sockets.length).toBe(1)
  expect<string[]>(shardErrors).toEqual([
    'Shard host is invalid',
    'Shard host is invalid',
    'Shard host is invalid',
    'Shard URL is invalid',
    'Shard URL is invalid',
  ])

  const delivered: string[] = []
  const offFirst = shardClient.on<Chat>(Chat, (packet: Chat): void => {
    delivered.push(`first:${packet.text}`)
  })
  offFirst()
  shardClient.on<Chat>(Chat, (packet: Chat): void => {
    delivered.push(`second:${packet.text}`)
  })
  offFirst()

  sockets[0]?.triggerMessage('{"type":"chat","room":1,"text":"alive"}')
  expect<string[]>(delivered).toEqual(['second:alive'])
  shardClient.close()

  /**
   * Packet carrying ruled permission flags
   * @class
   */
  class Flagged extends Packet.of({
    permissions: Field.flags(['read', 'write', 'admin']).check(
      (
        value: Readonly<Record<'read' | 'write' | 'admin', boolean>>,
      ): string | null =>
        value.admin && !value.read ? 'Admin requires read' : null,
    ),
  }) {}

  const binary = BrowserProtocol.binary({ length: 2, opcode: 1 }).add<Flagged>(
    1,
    Flagged,
  )
  const valid = Flagged.of({
    permissions: { read: true, write: false, admin: true },
  })
  expect<object>(binary.decode(binary.encode(valid))).toEqual(valid)
  expect<() => unknown>((): unknown =>
    binary.encode(
      Flagged.of({
        permissions: { read: false, write: false, admin: true },
      }),
    ),
  ).toThrow('Admin requires read')
  expect<() => unknown>((): unknown =>
    binary.encode(
      Flagged.of({
        permissions: {
          read: true,
        } as unknown as Readonly<Record<'read' | 'write' | 'admin', boolean>>,
      }),
    ),
  ).toThrow('Flags are invalid')

  const compiledEntry = new URL('../../src/compiled/index.ts', import.meta.url)
    .pathname
  const trustedScript = [
    'Object.defineProperty(globalThis, "trustedTypes", { value: {}, configurable: true })',
    'const Blocked = function () { throw new TypeError("Requires TrustedScript") }',
    'Object.defineProperty(globalThis, "Function", { value: Blocked, configurable: true })',
    `const { Compiled } = await import(${JSON.stringify(compiledEntry)})`,
    'const built = Compiled.tryBuild([], [], "return () => 1")',
    'if (built !== null || Compiled.supported()) throw new Error("Expected Trusted Types fallback")',
  ].join('\n')

  const child = Bun.spawn([globalThis.process.execPath, '-e', trustedScript], {
    /**
     * Capture stderr for diagnostic failures
     */
    stderr: 'pipe',
  })
  const childCode = await child.exited
  const childStderr = await new Response(child.stderr).text()
  expect<string>(childStderr).toBe('')
  expect<number>(childCode).toBe(0)
})

test('takes trailing bytes behind a default or a transform', (): void => {
  const rest = Field.bytes({ prefix: 0 })

  /**
   * Room and whatever follows
   * @class
   */
  class Fallback extends Packet.of({
    room: Field.uint8(),
    rest: Field.default<Uint8Array>(rest, new Uint8Array()),
  }) {}

  /**
   * Room and whatever follows, held as text
   * @class
   */
  class Turned extends Packet.of({
    room: Field.uint8(),
    rest: Field.transform<Uint8Array, string>(rest, {
      decode: (wire: Uint8Array): string => new TextDecoder().decode(wire),
      encode: (value: string): Uint8Array => new TextEncoder().encode(value),
    }),
  }) {}

  const browser = BrowserProtocol.binary({ length: 2, opcode: 1 })
    .add<Fallback>(1, Fallback)
    .add<Turned>(2, Turned)
  const server = BinaryProtocol.of({ length: 2, opcode: 1 })
    .add<Fallback>(1, Fallback)
    .add<Turned>(2, Turned)

  for (const packet of [
    Fallback.of({ room: 5, rest: Uint8Array.of(7, 8) }),
    Turned.of({ room: 5, rest: 'hi' }),
  ]) {
    const bytes = browser.encode(packet)

    expect<unknown>(server.decode(ByteBuf.wrap(bytes))).toEqual(packet)
  }
})
