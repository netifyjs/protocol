import { expect, spyOn, test } from 'bun:test'
import {
  ByteBuf,
  EmbeddedChannel,
  WebSocketBootstrap,
  type WebSocketChannel,
} from '@netifyjs/netify'

import { Compiled } from '../../../src/format/compiled/index.ts'
import {
  BinaryProtocol,
  Field,
  Packet,
  PacketDispatcher,
  Schema,
  type BinaryFrameCodec,
  type NestedField,
  type SchemaType,
} from '../../../src/index.ts'
import {
  Chat,
  Echo,
  Sample,
  joined,
  sample,
  values,
  serve,
  trickle,
} from '../../fixtures/packets/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * Both packets under a two byte length and a one byte opcode
 * @param role which end it speaks for
 */
const game = (role: 'server' | 'client'): BinaryProtocol =>
  BinaryProtocol.of({ length: 2, opcode: 1, maxFrameLength: 1024, role })
    .add<Chat>(1, Chat)
    .add<Sample>(2, Sample)

test('reads packets split across reads and writes replies straight to the socket', async (): Promise<void> => {
  const client = game('client')
  const notes = new Notes()
  const { channel, wire } = serve(game('server').codec(), notes)

  await trickle(
    channel,
    joined(
      client.encode(Chat.of({ room: 7, text: 'hi there' })),
      client.encode(sample),
    ),
    3,
  )

  const replies = ByteBuf.wrap(wire.bytes)

  expect<unknown>(client.decode(replies)).toEqual(
    Chat.of({ room: 7, text: 'HI THERE' }),
  )
  expect<unknown>(client.decode(replies)).toEqual(sample)
  expect<unknown>(client.decode(replies)).toBeNull()
  expect<string[]>(notes.warnings).toEqual([])
})

test('hangs up on frames and fields it shouldn’t take', async (): Promise<void> => {
  const long = [0, 70, 1, 0, 7, 0, 65, ...new Array<number>(65).fill(97)]
  const cases: [number[], string][] = [
    [[0xff, 0xff, 1], 'Frame is too large'],
    [[0, 0], 'Frame is too short'],
    [[0, 1, 9], 'Packet is unknown'],
    [[0, 3, 1, 0, 7], 'Packet is too short'],
    [[0, 6, 1, 0, 7, 0, 0, 1], 'Packet has bytes left over'],
    [long, 'Text is too long'],
  ]

  for (const [bytes, reason] of cases) {
    const notes = new Notes()
    const { channel, wire } = serve(game('server').codec(), notes)

    channel.receiveBytes(new Uint8Array(bytes))
    await channel.closed

    expect<boolean>(wire.ended).toBe(true)
    expect<string>(notes.warnings.join()).toContain(reason)
  }
})

test('refuses layouts, opcodes and values it can’t carry', (): void => {
  const tiny = BinaryProtocol.of({ length: 1, opcode: 1 }).add<Chat>(1, Chat)
  const wide = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Sample>(
    1,
    Sample,
  )

  expect((): BinaryProtocol =>
    BinaryProtocol.of({ length: 3 as 4, opcode: 1 }),
  ).toThrow('Length size is invalid')
  expect((): BinaryProtocol =>
    BinaryProtocol.of({ length: 1, opcode: 1, maxFrameLength: 300 }),
  ).toThrow('Frame length is invalid')
  expect((): BinaryProtocol => tiny.add<Sample>(1, Sample)).toThrow(
    'Opcode is taken',
  )
  expect((): BinaryProtocol => tiny.add<Sample>(256, Sample)).toThrow(
    'Opcode is out of range',
  )
  expect((): Uint8Array | null =>
    tiny.encode(Chat.of({ room: 70000, text: 'x' })),
  ).toThrow('Number is out of range')
  expect((): Uint8Array | null =>
    tiny.encode(Chat.of({ room: 1, text: 'x'.repeat(65) })),
  ).toThrow('Text is too long')
  expect((): Uint8Array | null =>
    wide.encode(Sample.of({ ...values, float64: Number.NaN })),
  ).toThrow('Number is not finite')
  expect((): Uint8Array | null =>
    wide.encode(Sample.of({ ...values, scores: [1, 2, 3, 4, 5] })),
  ).toThrow('List is too long')
  expect<Uint8Array | null>(tiny.encode(new Date())).toBeNull()
  expect((): unknown => Packet.of({ ['__proto__']: Field.uint8() })).toThrow(
    'Field name is reserved',
  )
})

/**
 * A room and whatever follows it
 * @class
 */
class Tail extends Packet.of({
  room: Field.uint16(),
  rest: Field.bytes({ prefix: 0 }),
}) {}

test('takes the rest of the packet as trailing bytes, and only last', (): void => {
  const tail = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Tail>(1, Tail)
  const bytes = tail.encode(Tail.of({ room: 5, rest: Uint8Array.of(7, 8, 9) }))

  expect<number[]>([...(bytes ?? [])]).toEqual([0, 6, 1, 0, 5, 7, 8, 9])
  expect<unknown>(tail.decode(ByteBuf.wrap(bytes ?? new Uint8Array()))).toEqual(
    Tail.of({ room: 5, rest: Uint8Array.of(7, 8, 9) }),
  )
  expect((): BinaryProtocol =>
    tail.add(
      2,
      Packet.of({ rest: Field.bytes({ prefix: 0 }), room: Field.uint8() }),
    ),
  ).toThrow('Rest of the packet must come last')
  expect((): BinaryProtocol =>
    tail.add(3, Packet.of({ inner: Field.packet<Tail>(Tail) })),
  ).toThrow('Rest of the packet must come last')
})

test('shares an opcode between a request and its reply', (): void => {
  const lines = (role: 'server' | 'client'): BinaryProtocol =>
    BinaryProtocol.of({ length: 2, opcode: 1, role })
      .add<Chat>(1, Chat, 'client')
      .add<Sample>(1, Sample, 'server')
  const server = lines('server')
  const client = lines('client')
  const request = Chat.of({ room: 2, text: 'go' })

  expect<unknown>(
    server.decode(ByteBuf.wrap(client.encode(request) ?? new Uint8Array())),
  ).toEqual(request)
  expect<unknown>(
    client.decode(ByteBuf.wrap(server.encode(sample) ?? new Uint8Array())),
  ).toEqual(sample)
  expect<Uint8Array | null>(server.encode(request)).toBeNull()
})

test('speaks the same packets over WebSocket, a message at a time', async (): Promise<void> => {
  const client = game('client')
  const server = await new WebSocketBootstrap()
    .childOptions({
      /**
       * Keeps failures out of the test output
       */
      logger: new Notes(),
    })
    .childHandler((channel: WebSocketChannel): void => {
      channel.pipeline
        .addLast<BinaryFrameCodec>('game', game('server').websocket())
        .addLast<PacketDispatcher>(
          'echo',
          PacketDispatcher.of().add<Echo>(new Echo()),
        )
    })
    .bind({ hostname: '127.0.0.1', port: 0 })
  const socket = new WebSocket(`ws://127.0.0.1:${String(server.port)}`)
  socket.binaryType = 'arraybuffer'
  const replies: unknown[] = []
  const done = Promise.withResolvers<undefined>()

  socket.onmessage = (event: MessageEvent<ArrayBuffer>): void => {
    replies.push(client.decode(ByteBuf.wrap(new Uint8Array(event.data))))
    if (replies.length === 2) done.resolve(undefined)
  }
  await new Promise<void>((resolve: () => void): void => {
    socket.onopen = (): void => {
      resolve()
    }
  })

  const first = client.encode(Chat.of({ room: 1, text: 'one' })) ?? []
  const second =
    client.encode(Chat.of({ room: 2, text: 'two' })) ?? new Uint8Array()
  socket.send(new Uint8Array([...first, ...second.subarray(0, 3)]))
  socket.send(second.subarray(3))
  await done.promise

  expect<unknown[]>(replies).toEqual([
    Chat.of({ room: 1, text: 'ONE' }),
    Chat.of({ room: 2, text: 'TWO' }),
  ])

  socket.close()
  await server.close()
})

test('carries full safe varints and rejects packets nested past the depth limit', (): void => {
  /**
   * Holds a signed varint at safe integer limits
   * @class
   */
  class Extreme extends Packet.of({ value: Field.varint() }) {}

  /**
   * Self-recursive node
   * @class
   */
  class Node {
    /**
     * Its fields in wire order
     */
    public static schema: Schema

    /**
     * Next node, or null
     */
    public readonly next: Node | null

    /**
     * @param next child node, or null
     */
    public constructor(next: Node | null) {
      this.next = next
    }

    /**
     * Builds a node from decoded values
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): Node {
      return new Node((values['next'] as Node | null | undefined) ?? null)
    }
  }
  Node.schema = Schema.of({})
  Node.schema = Schema.of({
    next: Field.optional<Node>(Field.packet<Node>(Node)),
  })

  const protocol = BinaryProtocol.of({
    length: 2,
    opcode: 2,
    maxFrameLength: 1024,
  })
    .add<Extreme>(1, Extreme)
    .add<Node>(2, Node)
  for (const value of [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
    const wire = protocol.encode(Extreme.of({ value })) ?? new Uint8Array()
    expect<unknown>(protocol.decode(ByteBuf.wrap(wire))).toEqual(
      Extreme.of({ value }),
    )
  }

  const deep = new Uint8Array(2 + 2 + 261)
  deep[0] = (263 >>> 8) & 0xff
  deep[1] = 263 & 0xff
  deep[2] = 0
  deep[3] = 2
  deep.fill(1, 4, 264)
  deep[264] = 0

  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(deep)),
  ).toThrow('Packet is too deep')

  const overlong = new Uint8Array([0, 4, 0, 1, 0x80, 0x00])
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(overlong)),
  ).toThrow('Varint is overlong')

  let chain: Node | null = null
  for (let index = 0; index <= 260; index++) chain = new Node(chain)

  expect<() => unknown>((): unknown => protocol.encode(chain)).toThrow(
    'Value is too deep',
  )
})

test('validates strict flags, patterns, maps, tuples, literals, rules and JSON fields in binary', (): void => {
  /**
   * Nested coordinates
   * @class
   */
  class Point extends Packet.of({ x: Field.int16(), y: Field.int16() }) {}

  /**
   * Exercises every compiled direct binary field kind
   * @class
   */
  class Rich extends Packet.of(
    {
      flag: Field.boolean(),
      tag: Field.string({ min: 2, max: 8, pattern: /^[a-z]+$/ }),
      raw: Field.bytes({ min: 1, max: 4, prefix: 1 }),
      kind: Field.literal<'rich'>('rich'),
      fallback: Field.default<number>(Field.uint8(), 5),
      pair: Field.tuple<
        [ReturnType<typeof Field.uint8>, ReturnType<typeof Field.int16>]
      >([Field.uint8(), Field.int16()]),
      point: Field.packet<Point>(Point),
      table: Field.map<string, number>(
        Field.string({ max: 8, prefix: 1 }),
        Field.uint16(),
        { max: 4, prefix: 1 },
      ),
      even: Field.uint8().check((value: number): string | null =>
        value % 2 === 0 ? null : 'Number is odd',
      ),
    },
    {
      check: (packet: { readonly even: number }): string | null =>
        packet.even <= 10 ? null : 'Number is capped',
    },
  ) {}

  /**
   * Holds a free-form JSON payload
   * @class
   */
  class Blob extends Packet.of({ data: Field.json({ depth: 2 }) }) {}

  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 })
    .add<Rich>(1, Rich)
    .add<Blob>(2, Blob)
  const richValues = {
    flag: true,
    tag: 'abc',
    raw: Uint8Array.of(1, 2),
    kind: 'rich' as const,
    pair: [3, -4] as const,
    point: Point.of({ x: 10, y: -20 }),
    table: new Map<string, number>([['a', 9]]),
    even: 4,
  }
  const valid = Rich.of(richValues)
  const wire = protocol.encode(valid) ?? new Uint8Array()

  expect<unknown>(protocol.decode(ByteBuf.wrap(wire))).toEqual(valid)

  const badFlag = wire.slice()
  badFlag[3] = 2
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(badFlag)),
  ).toThrow('Flag is invalid')

  expect<() => unknown>((): unknown =>
    protocol.encode(Rich.of({ ...richValues, tag: 'A1' })),
  ).toThrow('Text does not match')
  expect<() => unknown>((): unknown =>
    protocol.encode(Rich.of({ ...richValues, even: 3 })),
  ).toThrow('Number is odd')
  expect<() => unknown>((): unknown =>
    protocol.encode(Rich.of({ ...richValues, even: 12 })),
  ).toThrow('Number is capped')

  const dupJson = new TextEncoder().encode('{"a":1,"a":2}')
  const dupFrame = new Uint8Array(3 + 2 + dupJson.length)
  dupFrame[0] = ((1 + 2 + dupJson.length) >>> 8) & 0xff
  dupFrame[1] = (1 + 2 + dupJson.length) & 0xff
  dupFrame[2] = 2
  dupFrame[3] = (dupJson.length >>> 8) & 0xff
  dupFrame[4] = dupJson.length & 0xff
  dupFrame.set(dupJson, 5)
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(dupFrame)),
  ).toThrow('Field is duplicated')

  const deepJson = new TextEncoder().encode('[[[1]]]')
  const deepFrame = new Uint8Array(3 + 2 + deepJson.length)
  deepFrame[0] = ((1 + 2 + deepJson.length) >>> 8) & 0xff
  deepFrame[1] = (1 + 2 + deepJson.length) & 0xff
  deepFrame[2] = 2
  deepFrame[3] = (deepJson.length >>> 8) & 0xff
  deepFrame[4] = deepJson.length & 0xff
  deepFrame.set(deepJson, 5)
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(deepFrame)),
  ).toThrow('Value is too deep')
})

test('compresses large binary frames above threshold with Zstd and blocks zip bombs', (): void => {
  /**
   * Text payload packet for compression tests
   * @class
   */
  class BlobPacket extends Packet.of({
    text: Field.string({ max: 16_384, prefix: 2 }),
  }) {}

  const protocol = BinaryProtocol.of({
    /**
     * Two byte frame length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Threshold compression settings
     */
    compression: {
      /**
       * Compress payloads at least 128 bytes long
       */
      threshold: 128,
      /**
       * Cap decompressed size
       */
      maxDecompressedBytes: 4096,
      /**
       * Cap compression ratio
       */
      maxCompressionRatio: 50,
    },
  }).add<BlobPacket>(1, BlobPacket)

  const small = BlobPacket.of({ text: 'hello' })
  const smallWire = protocol.encode(small)
  if (smallWire === null) throw new Error('Small packet did not encode')

  expect<number | undefined>(smallWire[2]).toBe(0)
  expect<unknown>(protocol.decode(ByteBuf.wrap(smallWire))).toEqual(small)

  const large = BlobPacket.of({ text: 'alpha-beta-gamma-'.repeat(40) })
  const largeWire = protocol.encode(large)
  if (largeWire === null) throw new Error('Large packet did not encode')

  expect<number | undefined>(largeWire[2]).toBe(1)
  expect<number>(largeWire.length).toBeLessThan(large.text.length)
  expect<unknown>(protocol.decode(ByteBuf.wrap(largeWire))).toEqual(large)

  const badFlag = smallWire.slice()
  badFlag[2] = 2
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(badFlag)),
  ).toThrow('Compression flag is invalid')

  const corrupt = new Uint8Array([0, 5, 1, 0xde, 0xad, 0xbe, 0xef])
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(corrupt)),
  ).toThrow('Decompression failed')

  const bombPayload = new Uint8Array(3000).fill(0x41)
  const bombCompressed = Bun.zstdCompressSync(bombPayload)
  const bombFrame = new Uint8Array(2 + 1 + bombCompressed.length)
  const bombBodySize = 1 + bombCompressed.length
  bombFrame[0] = (bombBodySize >>> 8) & 0xff
  bombFrame[1] = bombBodySize & 0xff
  bombFrame[2] = 1
  bombFrame.set(bombCompressed, 3)
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(bombFrame)),
  ).toThrow('Compression ratio is too high')

  const oversizePayload = new Uint8Array(5000).fill(0x42)
  const oversizeCompressed = Bun.zstdCompressSync(oversizePayload)
  const oversizeFrame = new Uint8Array(2 + 1 + oversizeCompressed.length)
  const oversizeBodySize = 1 + oversizeCompressed.length
  oversizeFrame[0] = (oversizeBodySize >>> 8) & 0xff
  oversizeFrame[1] = oversizeBodySize & 0xff
  oversizeFrame[2] = 1
  oversizeFrame.set(oversizeCompressed, 3)
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(oversizeFrame)),
  ).toThrow('Decompressed frame is too large')

  const wrapCompressed = (payload: Uint8Array): Uint8Array => {
    const bodySize = 1 + payload.length
    const frame = new Uint8Array(2 + bodySize)
    frame[0] = (bodySize >>> 8) & 0xff
    frame[1] = bodySize & 0xff
    frame[2] = 1
    frame.set(payload, 3)
    return frame
  }

  const missingFcs = new Uint8Array([
    0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x00, 0x09, 0x00, 0x00, 0x41,
  ])
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(wrapCompressed(missingFcs))),
  ).toThrow('Compressed frame is invalid')

  const skippable = new Uint8Array([
    0x50, 0x2a, 0x4d, 0x18, 0x00, 0x00, 0x00, 0x00,
  ])
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(wrapCompressed(skippable))),
  ).toThrow('Compressed frame is invalid')

  const singleCompressed = Bun.zstdCompressSync(new Uint8Array([1, 0, 1, 0x61]))
  const concatenated = new Uint8Array(singleCompressed.length * 2)
  concatenated.set(singleCompressed, 0)
  concatenated.set(singleCompressed, singleCompressed.length)
  expect<() => unknown>((): unknown =>
    protocol.decode(ByteBuf.wrap(wrapCompressed(concatenated))),
  ).toThrow('Compressed frame is invalid')
})

test('sends highly-compressible binary payloads uncompressed and stitches straddling stream frames', (): void => {
  /**
   * Packet holding a 4 KiB binary buffer
   * @class
   */
  class Chunk extends Packet.of({
    data: Field.bytes({ max: 8192, prefix: 2 }),
  }) {}

  const compressed = BinaryProtocol.of({
    /**
     * Two byte frame length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Default Zstd compression settings
     */
    compression: {},
  }).add<Chunk>(1, Chunk)

  const zeros = Chunk.of({ data: new Uint8Array(4096) })
  const wire = compressed.encode(zeros)
  if (wire === null) throw new Error('Zeros packet did not encode')

  expect<number | undefined>(wire[2]).toBe(0)
  expect<unknown>(compressed.decode(ByteBuf.wrap(wire))).toEqual(zeros)

  const stream = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Chat>(1, Chat)
  const first = stream.encode(Chat.of({ room: 1, text: 'first-frame' }))
  const second = stream.encode(Chat.of({ room: 2, text: 'second-frame' }))
  const third = stream.encode(Chat.of({ room: 3, text: 'third-frame' }))
  if (first === null || second === null || third === null) {
    throw new Error('Chat packets did not encode')
  }

  const all = joined(first, second, third)
  const channel = EmbeddedChannel.of(stream.codec())
  channel.writeInbound(all.subarray(0, 1))
  channel.writeInbound(all.subarray(1, first.length + 3))
  channel.writeInbound(all.subarray(first.length + 3))

  expect<Chat | null>(channel.readInbound<Chat>()).toEqual(
    Chat.of({ room: 1, text: 'first-frame' }),
  )
  expect<Chat | null>(channel.readInbound<Chat>()).toEqual(
    Chat.of({ room: 2, text: 'second-frame' }),
  )
  expect<Chat | null>(channel.readInbound<Chat>()).toEqual(
    Chat.of({ room: 3, text: 'third-frame' }),
  )
})

test('keeps compiled source small for deep trees of packets', (): void => {
  /**
   * Bottom of the tree
   * @class
   */
  class Leaf extends Packet.of({
    name: Field.string(),
    size: Field.varuint(),
  }) {}

  /**
   * Four of whatever is below
   * @param inner packet one level down
   */
  const four = (inner: SchemaType<object>): SchemaType<object> =>
    class extends Packet.of({
      a: Field.packet<object>(inner),
      b: Field.packet<object>(inner),
      c: Field.packet<object>(inner),
      d: Field.packet<object>(inner),
    }) {}

  const build = spyOn(Compiled, 'build')
  let type: SchemaType<object> = Leaf
  let value: object = Leaf.of({ name: 'leaf', size: 300 })
  for (let level = 0; level < 5; level++) {
    type = four(type)
    value = type.from({ a: value, b: value, c: value, d: value })
  }

  const binary = BinaryProtocol.of({
    length: 4,
    opcode: 1,
    maxFrameLength: 100_000,
  }).add<object>(1, type)
  const sizes = build.mock.calls.map((call): number => call[2].length)
  build.mockRestore()

  const bytes = binary.encode(value) ?? new Uint8Array(0)
  expect<object | null>(binary.decode(ByteBuf.wrap(bytes))).toEqual(value)
  expect<number>(Math.max(...sizes)).toBeLessThan(100_000)
})

test('turns each value into its wire form once', (): void => {
  let encoded = 0
  let checked = 0
  const word = Field.transform<string, string>(Field.string(), {
    decode: (wire: string): string => wire.toLowerCase(),
    encode: (value: string): string => {
      encoded += 1
      return value.toUpperCase()
    },
  })

  /**
   * One side of a union
   * @class
   */
  class Walk extends Packet.of({
    kind: Field.literal('walk'),
    note: Field.string().check((note: string): string | null => {
      checked += 1
      return note === 'bad' ? 'Note is invalid' : null
    }),
  }) {}

  /**
   * Other side of a union
   * @class
   */
  class Stop extends Packet.of({
    kind: Field.literal('stop'),
    note: Field.string(),
  }) {}

  /**
   * Packet of values worked out before writing
   * @class
   */
  class Work extends Packet.of({
    words: Field.list<string>(word),
    maybe: Field.optional<string>(word),
    move: Field.union<[NestedField<Stop>, NestedField<Walk>]>([
      Field.packet<Stop>(Stop),
      Field.packet<Walk>(Walk),
    ]),
  }) {}

  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Work>(
    1,
    Work,
  )
  const work = (note: string): Work =>
    Work.of({
      words: ['a', 'b', 'c'],
      maybe: 'd',
      move: Walk.of({ kind: 'walk', note }),
    })
  const packet = work('hi')
  checked = 0
  const bytes = protocol.encode(packet)

  expect<number>(encoded).toBe(4)
  expect<number>(checked).toBe(1)
  if (bytes === null) throw new Error('Expected bytes')

  expect<unknown>(protocol.decode(ByteBuf.wrap(bytes))).toEqual(packet)
  expect<() => unknown>((): unknown => protocol.encode(work('bad'))).toThrow(
    'Note is invalid',
  )
})
