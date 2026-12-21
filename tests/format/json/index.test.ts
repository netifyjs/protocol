import { expect, test } from 'bun:test'
import {
  ByteBuf,
  Channel,
  EmbeddedChannel,
  Runtime,
  WebSocketBootstrap,
  type WebSocketChannel,
} from '@netifyjs/netify'

import {
  Field,
  JsonProtocol,
  Opened,
  Packet,
  PacketDispatcher,
  Schema,
  Session,
  on,
  when,
  type JsonValue,
  type PacketGroup,
  type TextCodec,
  type TextFrameCodec,
} from '../../../src/index.ts'
import { JsonByteReader } from '../../../src/format/json/read/compiler/index.ts'
import { TreeFields } from '../../../src/format/tree/index.ts'
import {
  Chat,
  Sample,
  joined,
  sample,
  serve,
  trickle,
} from '../../fixtures/packets/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'
import { Wire } from '../../fixtures/wire/index.ts'

/**
 * Both packets by name, a line each
 * @param role which end it speaks for
 */
const game = (role: 'server' | 'client'): JsonProtocol =>
  JsonProtocol.of({ maxFrameLength: 1024, role })
    .add<Chat>('chat', Chat)
    .add<Sample>('sample', Sample)

/**
 * Passes every line said in it on to everyone
 * @class
 */
class Lobby {
  /**
   * Everyone connected
   */
  private readonly room: PacketGroup<string>

  /**
   * @param room everyone connected
   */
  public constructor(room: PacketGroup<string>) {
    this.room = room
  }

  /**
   * Lets a newcomer in
   * @param session who arrived
   */
  @when<Opened>(Opened)
  public opened(session: Session<string>): void {
    this.room.add(session)
  }

  /**
   * Tells everyone a line
   * @param session who said it
   * @param packet their line
   */
  @on<Chat>(Chat)
  public chat(session: Session<string>, packet: Chat): void {
    this.room.send(packet)
  }
}

test('reads lines split across reads and keeps every field kind', async (): Promise<void> => {
  const client = game('client')
  const notes = new Notes()
  const { channel, wire } = serve(game('server').codec(), notes)

  await trickle(
    channel,
    joined(
      new TextEncoder().encode('\n\r\n'),
      new TextEncoder().encode('{"room":7,"type":"chat","text":"hi"}\r\n'),
      client.encode(sample),
    ),
    5,
  )

  const replies = ByteBuf.wrap(wire.bytes)

  expect<string>(
    new TextDecoder().decode(wire.bytes).split('\n')[0] ?? '',
  ).toBe('{"type":"chat","room":7,"text":"HI"}')
  expect<unknown>(client.decode(replies)).toEqual(
    Chat.of({ room: 7, text: 'HI' }),
  )
  expect<unknown>(client.decode(replies)).toEqual(sample)
  expect<string[]>(notes.warnings).toEqual([])
})

test('hangs up on lines it shouldn’t take', async (): Promise<void> => {
  const cases: [string, string][] = [
    ['not json\n', 'Packet is invalid'],
    ['[1]\n', 'Packet is invalid'],
    ['{"type":"nope"}\n', 'Packet is unknown'],
    ['{"type":"chat","room":7,"text":"x","extra":1}\n', 'Field is unknown'],
    [
      '{"type":"chat","__proto__":{},"room":7,"text":"x"}\n',
      'Field is unknown',
    ],
    [
      '{"type":"sample","type":"chat","room":7,"text":"x"}\n',
      'Field is duplicated',
    ],
    ['{"type":"chat","room":7,"room":8,"text":"x"}\n', 'Field is duplicated'],
    [
      '{"type":"chat","room":7,"\\u0072oom":8,"text":"x"}\n',
      'Field is duplicated',
    ],
    ['{"type":"sample","nested":{"room":1,"room":2}}\n', 'Field is duplicated'],
    ['{"type":"chat","room":7}\n', 'Field is missing'],
    ['{"type":"chat","room":"7","text":"x"}\n', 'Number is invalid'],
    ['{"type":"chat","room":70000,"text":"x"}\n', 'Number is out of range'],
    [
      `{"type":"chat","room":7,"text":"${'a'.repeat(65)}"}\n`,
      'Text is too long',
    ],
    ['x'.repeat(2000), 'Frame is too large'],
  ]

  for (const [line, reason] of cases) {
    const notes = new Notes()
    const { channel } = serve(game('server').codec(), notes)

    channel.receiveBytes(new TextEncoder().encode(line))
    await channel.closed

    expect<string>(notes.warnings.join()).toContain(reason)
  }
})

test('refuses names, keys and values it can’t carry', (): void => {
  const json = game('server')

  expect((): JsonProtocol =>
    json.add<Sample>('chat', Sample, 'client'),
  ).toThrow('Name is taken')
  expect((): JsonProtocol =>
    json.add('typed', Packet.of({ type: Field.uint8() })),
  ).toThrow('Field name is taken')
  expect((): JsonProtocol => JsonProtocol.of({ key: '__proto__' })).toThrow(
    'Key is invalid',
  )
  expect<Uint8Array | null>(json.encode(new Date())).toBeNull()
  expect((): Uint8Array | null =>
    json.encode(Chat.of({ room: 70000, text: 'x' })),
  ).toThrow('Number is out of range')
  expect((): Uint8Array | null =>
    JsonProtocol.of({ maxFrameLength: 16 })
      .add<Chat>('chat', Chat)
      .encode(Chat.of({ room: 1, text: 'too long for this' })),
  ).toThrow('Packet is too large')
})

test('speaks text messages over WebSocket and broadcasts to a group with a line member in it', async (): Promise<void> => {
  const protocol = game('server')
  const room = protocol.group<string>()
  const wire = new Wire()
  const line = new Channel(wire, {
    /**
     * Keeps failures out of the test output
     */
    logger: new Notes(),
  })
  line.pipeline
    .addLast<TextCodec>('game', protocol.codec())
    .addLast<PacketDispatcher>(
      'lobby',
      PacketDispatcher.of<string>().add<Lobby>(new Lobby(room)),
    )
  line.activate()
  const server = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Keeps failures out of the test output
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<TextFrameCodec>('game', protocol.websocket())
        .addLast<PacketDispatcher>(
          'lobby',
          PacketDispatcher.of<string>().add<Lobby>(new Lobby(room)),
        )
    })
    .bind({ hostname: '127.0.0.1', port: 0 })
  const heard: string[][] = [[], []]
  const sockets = await Promise.all(
    heard.map(
      (lines: string[]): Promise<WebSocket> =>
        new Promise<WebSocket>((resolve: (socket: WebSocket) => void): void => {
          const socket = new WebSocket(`ws://127.0.0.1:${String(server.port)}`)
          socket.onmessage = (event: MessageEvent<string>): void => {
            lines.push(event.data)
          }
          socket.onopen = (): void => {
            resolve(socket)
          }
        }),
    ),
  )

  while (room.size < 3) await Bun.sleep(5)
  sockets[0]?.send('{"type":"chat","room":1,"text":"hello"}')
  while (heard[1]?.length !== 1) await Bun.sleep(5)

  expect<string[][]>(heard).toEqual([
    ['{"type":"chat","room":1,"text":"hello"}'],
    ['{"type":"chat","room":1,"text":"hello"}'],
  ])
  await line.flushed()
  expect<string>(new TextDecoder().decode(wire.bytes)).toBe(
    '{"type":"chat","room":1,"text":"hello"}\n',
  )

  const loud = sockets[1]
  if (loud === undefined) throw new Error('Socket is missing')

  const dropped = Promise.withResolvers<undefined>()
  loud.onclose = (): void => {
    dropped.resolve(undefined)
  }
  loud.send(`{"type":"chat","room":1,"text":"${'x'.repeat(2000)}"}`)
  await dropped.promise

  for (const socket of sockets) socket.close()
  await server.close()
})

test('compiles signed numbers, floats, choices, optionals, lists and nested packets and guards depth', (): void => {
  /**
   * Inner coordinates
   * @class
   */
  class Inner extends Packet.of({
    dx: Field.int16(),
    note: Field.optional<string>(Field.string({ max: 16 })),
  }) {}

  /**
   * Packet using all compiled JSON byte kinds
   * @class
   */
  class Detailed extends Packet.of({
    signed: Field.int32(),
    big: Field.varint(),
    ratio: Field.float64(),
    mode: Field.choice<'fast' | 'slow'>(['fast', 'slow']),
    opt: Field.optional<number>(Field.uint32()),
    items: Field.list<number>(Field.int16(), { max: 8 }),
    inner: Field.packet<Inner>(Inner),
  }) {}

  const protocol = JsonProtocol.of({ maxFrameLength: 4096 }).add<Detailed>(
    'detailed',
    Detailed,
  )
  const first = Detailed.of({
    signed: -123456,
    big: 9876543210,
    ratio: -0.125,
    mode: 'fast',
    opt: 42000,
    items: [-10, 0, 2000],
    inner: Inner.of({ dx: -7, note: 'ok' }),
  })
  const second = Detailed.of({
    signed: 0,
    big: -42,
    ratio: 3.5,
    mode: 'slow',
    opt: null,
    items: [],
    inner: Inner.of({ dx: 5, note: null }),
  })

  for (const packet of [first, second]) {
    const wire = protocol.encode(packet) ?? new Uint8Array()
    expect<unknown>(protocol.decode(ByteBuf.wrap(wire))).toEqual(packet)

    const crlf = new Uint8Array(wire.length + 1)
    crlf.set(wire.subarray(0, wire.length - 1), 0)
    crlf[wire.length - 1] = 0x0d
    crlf[wire.length] = 0x0a
    expect<unknown>(protocol.decode(ByteBuf.wrap(crlf))).toEqual(packet)

    const body = protocol.encodeBody(packet) ?? new Uint8Array()
    expect<unknown>(protocol.decodeBytes(body, 0, body.length)).toEqual(packet)
  }

  const deep = `${'{"a":'.repeat(260)}1${'}'.repeat(260)}`
  expect<() => unknown>((): unknown => protocol.message(deep)).toThrow(
    'Packet is too deep',
  )
})

test('strips unknown JSON fields under strip mode and rejects duplicate and prototype keys', (): void => {
  /**
   * Inner detail packet
   * @class
   */
  class Detail extends Packet.of({ count: Field.uint16() }) {}

  /**
   * Outer packet holding a nested detail
   * @class
   */
  class Envelope extends Packet.of({
    name: Field.string({ max: 16 }),
    detail: Field.packet<Detail>(Detail),
  }) {}

  const stripping = JsonProtocol.of({
    /**
     * Strip undeclared keys for forward compatibility
     */
    unknownFields: 'strip',
  }).add<Envelope>('env', Envelope)

  const known = Envelope.of({ name: 'ada', detail: Detail.of({ count: 3 }) })
  const canonical = stripping.encode(known) ?? new Uint8Array()
  expect<unknown>(stripping.decode(ByteBuf.wrap(canonical))).toEqual(known)

  const forward = new TextEncoder().encode(
    '{"type":"env","name":"ada","future":123,"detail":{"count":3,"extra":"ignored"}}\n',
  )
  expect<unknown>(stripping.decode(ByteBuf.wrap(forward))).toEqual(known)

  expect<() => unknown>((): unknown =>
    stripping.message(
      '{"type":"env","name":"ada","name":"bo","detail":{"count":1}}',
    ),
  ).toThrow('Field is duplicated')

  for (const dangerous of ['__proto__', 'constructor', 'prototype']) {
    expect<() => unknown>((): unknown =>
      JsonProtocol.of({
        /**
         * Forbidden type tag key
         */
        key: dangerous,
      }),
    ).toThrow('Key is invalid')
    expect<() => unknown>((): unknown =>
      stripping.message(
        `{"type":"env","name":"ada","${dangerous}":{},"detail":{"count":1}}`,
      ),
    ).toThrow('Key is invalid')
    expect<() => unknown>((): unknown =>
      stripping.message(
        `{"type":"env","name":"ada","detail":{"count":1,"${dangerous}":1}}`,
      ),
    ).toThrow('Key is invalid')
  }

  /**
   * Packet carrying a 25-char float64, quantised value and medium ASCII text
   * @class
   */
  class Precise extends Packet.of({
    value: Field.float64(),
    quant: Field.quantized({
      /**
       * Lower bound
       */
      min: -1,
      /**
       * Upper bound
       */
      max: 1,
      /**
       * Sixteen bit precision
       */
      bits: 16,
    }),
    text: Field.string({ max: 300 }),
  }) {}

  const preciseProtocol = JsonProtocol.of().add<Precise>('precise', Precise)
  const sender = EmbeddedChannel.of(preciseProtocol.codec())
  const receiver = EmbeddedChannel.of(preciseProtocol.codec())
  const input = Precise.of({
    value: -0.0000012345678901234567,
    quant: -0.0000012345678901234567,
    text: 'a'.repeat(120),
  })
  Session.of<unknown>(sender).send(input)
  const staged = sender.readOutbound()
  expect<boolean>(staged !== null).toBe(true)
  if (staged !== null) receiver.writeInbound(staged)

  const received = receiver.readInbound<Precise>()
  expect<number | undefined>(received?.value).toBe(-0.0000012345678901234567)
  expect<string | undefined>(received?.text).toBe('a'.repeat(120))

  const escaped = Precise.of({
    value: 1.5,
    quant: 1,
    text: 'line "1"\nwith emoji 🎉',
  })
  const originalEncode = preciseProtocol.encode.bind(preciseProtocol)
  let fallbackEncodes = 0
  preciseProtocol.encode = (packet: unknown): Uint8Array | null => {
    fallbackEncodes += 1
    return originalEncode(packet)
  }

  Session.of<unknown>(sender).send(escaped)
  expect<number>(fallbackEncodes).toBe(0)
  preciseProtocol.encode = originalEncode

  for (;;) {
    const chunk = sender.readOutbound()
    if (chunk === null) break
    if (chunk.length > 0) receiver.writeInbound(chunk)
  }

  const decodedEscaped = receiver.readInbound<Precise>()
  expect<string | undefined>(decodedEscaped?.text).toBe(escaped.text)

  const encodedStream = preciseProtocol.encode(escaped)
  const encodedBody = preciseProtocol.encodeBody(escaped)
  if (encodedStream === null || encodedBody === null) {
    throw new Error('Escaped JSON did not encode')
  }

  expect<number>(encodedStream.length).toBe(encodedBody.length + 1)
  expect<number | undefined>(encodedStream[encodedBody.length]).toBe(0x0a)
  expect<unknown>(
    preciseProtocol.decodeBytes(encodedBody, 0, encodedBody.length),
  ).toEqual(escaped)

  /**
   * Packet with a free JSON field that can hold itself
   * @class
   */
  class Dynamic extends Packet.of({
    value: Field.uint8({ max: 10 }),
    meta: Field.json(),
  }) {}

  const loop: JsonValue[] = []
  loop.push(loop)
  const dynamicProtocol = JsonProtocol.of().add<Dynamic>('dynamic', Dynamic)
  expect<() => number>((): number =>
    dynamicProtocol.measure(Dynamic.of({ value: 99, meta: loop })),
  ).toThrow('Number is out of range')

  const tiny = JsonProtocol.of({ maxFrameLength: 30 }).add<Precise>(
    'precise',
    Precise,
  )
  expect<() => string | null>((): string | null =>
    tiny.text(Precise.of({ value: 1, quant: 1, text: 'ok' })),
  ).toThrow('Packet is too large')
  expect<string | null>(
    preciseProtocol.text(Precise.of({ value: 1, quant: 1, text: 'ok' })),
  ).toBe('{"type":"precise","value":1,"quant":1,"text":"ok"}')
})

test('caps huge bigint strings and enforces container nesting depth in JSON byte readers', (): void => {
  /**
   * Packet with a 64-bit integer field
   * @class
   */
  class Counter extends Packet.of({ value: Field.int64() }) {}

  const counterProtocol = JsonProtocol.of({
    /**
     * Allow a large frame to exercise the digit cap directly
     */
    maxFrameLength: 100_000,
  }).add<Counter>('counter', Counter)
  const hugeDigits = `{"type":"counter","value":"${'9'.repeat(60_000)}"}`
  const hugeBytes = new TextEncoder().encode(hugeDigits)
  expect<() => object>((): object =>
    counterProtocol.decodeBytes(hugeBytes, 0, hugeBytes.length),
  ).toThrow('Number is invalid')

  /**
   * Recursive node holding nested children in a list
   * @class
   */
  class ListNode {
    /**
     * Wire schema populated below for recursion
     */
    public static schema: Schema = Schema.of({})

    /**
     * Child nodes
     */
    public readonly children: readonly ListNode[]

    /**
     * @param children child nodes
     */
    public constructor(children: readonly ListNode[]) {
      this.children = children
    }

    /**
     * Builds a node from decoded fields
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): ListNode {
      return new ListNode(
        (values['children'] as readonly ListNode[] | undefined) ?? [],
      )
    }
  }
  ListNode.schema = Schema.of({
    children: Field.list<ListNode>(Field.packet<ListNode>(ListNode)),
  })

  /**
   * Recursive node holding a nested child in a tuple
   * @class
   */
  class TupleNode {
    /**
     * Wire schema populated below for recursion
     */
    public static schema: Schema = Schema.of({})

    /**
     * Tag and optional child tuple
     */
    public readonly pair: readonly [number, TupleNode | null]

    /**
     * @param pair tag and optional child
     */
    public constructor(pair: readonly [number, TupleNode | null]) {
      this.pair = pair
    }

    /**
     * Builds a node from decoded fields
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): TupleNode {
      return new TupleNode(
        (values['pair'] as readonly [number, TupleNode | null] | undefined) ?? [
          0,
          null,
        ],
      )
    }
  }
  TupleNode.schema = Schema.of({
    pair: Field.tuple([
      Field.uint8(),
      Field.packet<TupleNode>(TupleNode).optional(),
    ] as const),
  })

  const deepProtocol = JsonProtocol.of({
    /**
     * Allow large frames to test depth rejection directly
     */
    maxFrameLength: 100_000,
  })
    .add<ListNode>('list', ListNode)
    .add<TupleNode>('tuple', TupleNode)

  let listJson = '{"children":[]}'
  for (let index = 0; index < 140; index++) {
    listJson = `{"children":[${listJson}]}`
  }

  const deepList = new TextEncoder().encode(
    `{"type":"list","children":[${listJson}]}`,
  )
  expect<() => object>((): object =>
    deepProtocol.decodeBytes(deepList, 0, deepList.length),
  ).toThrow('Packet is too deep')

  let tupleJson = 'null'
  for (let index = 0; index < 140; index++) {
    tupleJson = `{"pair":[1,${tupleJson}]}`
  }

  const deepTuple = new TextEncoder().encode(
    `{"type":"tuple","pair":[1,${tupleJson}]}`,
  )
  expect<() => object>((): object =>
    deepProtocol.decodeBytes(deepTuple, 0, deepTuple.length),
  ).toThrow('Packet is too deep')
})

test('decodes 16-digit safe integers on the JSON byte reader fast path', (): void => {
  /**
   * Packet holding 16-digit safe integer values and map keys
   * @class
   */
  class SafeIntegerPacket extends Packet.of({
    /**
     * Signed safe integer
     */
    signed: Field.varint(),
    /**
     * Unsigned safe integer
     */
    unsigned: Field.varuint(),
    /**
     * Map keyed by signed safe integers
     */
    table: Field.map(Field.varint(), Field.uint8()),
  }) {}

  const protocol = JsonProtocol.of({
    /**
     * Frame size limit
     */
    maxFrameLength: 1024,
  }).add<SafeIntegerPacket>('safe', SafeIntegerPacket)
  const fastReader = JsonByteReader.compile<SafeIntegerPacket>(
    SafeIntegerPacket,
    Runtime.current.bytes,
    new TreeFields({ text: false, bigints: false, bytes: false }),
  )

  const encoder = new TextEncoder()
  const maxSafe = 9_007_199_254_740_991
  const minSafe = -9_007_199_254_740_991

  const validJson = `{"type":"safe","signed":${String(minSafe)},"unsigned":${String(maxSafe)},"table":{"${String(minSafe)}":1,"${String(maxSafe)}":2}}`
  const validBytes = encoder.encode(validJson)
  const bodyStart = '{"type":"safe"'.length

  const fastDecoded = fastReader(
    validBytes,
    bodyStart,
    validBytes.length,
  ) as SafeIntegerPacket | null
  expect<boolean>(fastDecoded !== null).toBe(true)
  expect<number | undefined>(fastDecoded?.signed).toBe(minSafe)
  expect<number | undefined>(fastDecoded?.unsigned).toBe(maxSafe)
  expect<number | undefined>(fastDecoded?.table.get(minSafe)).toBe(1)
  expect<number | undefined>(fastDecoded?.table.get(maxSafe)).toBe(2)

  const roundTrip = protocol.decodeBytes(
    validBytes,
    0,
    validBytes.length,
  ) as SafeIntegerPacket
  expect<number>(roundTrip.signed).toBe(minSafe)
  expect<number>(roundTrip.unsigned).toBe(maxSafe)
  expect<number | undefined>(roundTrip.table.get(minSafe)).toBe(1)
  expect<number | undefined>(roundTrip.table.get(maxSafe)).toBe(2)

  const overflowCases = [
    `{"type":"safe","signed":9007199254740992,"unsigned":1,"table":{}}`,
    `{"type":"safe","signed":-9007199254740992,"unsigned":1,"table":{}}`,
    `{"type":"safe","signed":1,"unsigned":9007199254740992,"table":{}}`,
    `{"type":"safe","signed":1,"unsigned":1,"table":{"9007199254740992":1}}`,
    `{"type":"safe","signed":1,"unsigned":1,"table":{"-9007199254740992":1}}`,
  ]
  for (const payload of overflowCases) {
    const bytes = encoder.encode(payload)
    expect<unknown>(fastReader(bytes, bodyStart, bytes.length)).toBeNull()
    expect<() => object>((): object =>
      protocol.decodeBytes(bytes, 0, bytes.length),
    ).toThrow()
  }
})
