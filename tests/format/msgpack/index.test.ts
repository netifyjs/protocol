import { expect, spyOn, test } from 'bun:test'
import {
  BinaryWebSocketFrame,
  ByteBuf,
  Channel,
  ContinuationWebSocketFrame,
  EmbeddedChannel,
  InboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'
import { decode, encode } from '@msgpack/msgpack'

import {
  Field,
  MessagePackProtocol,
  Packet,
  Schema,
  type MessagePackFrameCodec,
} from '../../../src/index.ts'
import { MessagePackReader } from '../../../src/format/msgpack/reader/index.ts'
import { MessagePackWriter } from '../../../src/format/msgpack/writer/index.ts'
import {
  Chat,
  Sample,
  joined,
  sample,
  serve,
  trickle,
  values,
} from '../../fixtures/packets/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'
import { Wire } from '../../fixtures/wire/index.ts'

/**
 * Both packets by name under a two byte length
 * @param role which end it speaks for
 */
const game = (role: 'server' | 'client'): MessagePackProtocol =>
  MessagePackProtocol.of({ length: 2, maxFrameLength: 1024, role })
    .add<Chat>('chat', Chat)
    .add<Sample>('sample', Sample)

/**
 * A value packed and given a two byte length
 * @param value anything MessagePack holds
 */
const framed = (value: unknown): Uint8Array => {
  const body = encode(value, { useBigInt64: true })

  return joined(new Uint8Array([body.length >>> 8, body.length & 0xff]), body)
}

/**
 * Keeps every packet that reaches it
 * @class
 */
class Seen extends InboundHandlerAdapter {
  /**
   * Packets in arrival order
   */
  public readonly packets: unknown[]

  /**
   * Starts with nothing seen
   */
  public constructor() {
    super()

    this.packets = []
  }

  /**
   * Keeps a packet
   * @param context the connection
   * @param message what arrived
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    this.packets.push(message)
  }
}

test('reads packets split across reads and writes replies straight to the socket', async (): Promise<void> => {
  const client = game('client')
  const notes = new Notes()
  const { channel, wire } = serve(game('server').codec(), notes)

  await trickle(
    channel,
    joined(
      framed({ type: 'chat', room: 7, text: 'hi' }),
      client.encode(sample),
    ),
    3,
  )

  const replies = ByteBuf.wrap(wire.bytes)

  expect<number[]>([...wire.bytes.subarray(0, 2)]).toEqual([0, 25])
  expect<unknown>(client.decode(replies)).toEqual(
    Chat.of({ room: 7, text: 'HI' }),
  )
  expect<unknown>(client.decode(replies)).toEqual(sample)
  expect<string[]>(notes.warnings).toEqual([])
})

test('hangs up on packets it shouldn’t take', async (): Promise<void> => {
  const cases: [Uint8Array, string][] = [
    [new Uint8Array([0xff, 0xff]), 'Frame is too large'],
    [new Uint8Array([0, 0]), 'Frame is too short'],
    [new Uint8Array([0, 1, 0xc1]), 'Packet is invalid'],
    [framed([1, 2]), 'Packet is invalid'],
    [
      framed({ type: 'chat', room: 7, text: new Date(0) }),
      'Extension is not allowed',
    ],
    [
      new Uint8Array([0, 6, 0xdd, 0xff, 0xff, 0xff, 0xff, 1]),
      'Packet is invalid',
    ],
    [
      joined(
        new Uint8Array([1, 45]),
        new Uint8Array(300).fill(0x91),
        new Uint8Array([1]),
      ),
      'Packet is too deep',
    ],
    [
      joined(
        new Uint8Array([0, 12, 0x81, 0xa9]),
        new TextEncoder().encode('__proto__'),
        new Uint8Array([1]),
      ),
      'Key is invalid',
    ],
    [framed({ type: 'nope' }), 'Packet is unknown'],
    [
      framed({ type: 'chat', room: 7, text: 'x', extra: 1 }),
      'Field is unknown',
    ],
    [framed({ type: 'chat', room: 2n ** 60n, text: 'x' }), 'Number is invalid'],
    [framed({ type: 'chat', room: -1, text: 'x' }), 'Number is out of range'],
  ]

  for (const [bytes, reason] of cases) {
    const notes = new Notes()
    const { channel } = serve(game('server').codec(), notes)

    channel.receiveBytes(bytes)
    await channel.closed

    expect<string>(notes.warnings.join()).toContain(reason)
  }
})

test('joins fragmented WebSocket messages and refuses ones too big to hold', (): void => {
  const server = game('server')
  const body = encode({ type: 'chat', room: 2, text: 'split' })
  const channel = new Channel(new Wire(), {
    /**
     * Keeps failures out of the test output
     */
    logger: new Notes(),
  })
  const seen = new Seen()
  channel.pipeline
    .addLast<MessagePackFrameCodec>('game', server.websocket())
    .addLast<Seen>('seen', seen)
  channel.activate()

  channel.pipeline.fireChannelRead(
    new BinaryWebSocketFrame(body.subarray(0, 4), false),
  )
  channel.pipeline.fireChannelRead(
    new ContinuationWebSocketFrame(body.subarray(4), true),
  )
  channel.pipeline.fireChannelRead(new BinaryWebSocketFrame(body))

  expect<unknown[]>(seen.packets).toEqual([
    Chat.of({ room: 2, text: 'split' }),
    Chat.of({ room: 2, text: 'split' }),
  ])
  expect<unknown>(
    server
      .websocket()
      .frame(server.encode(seen.packets[0]) ?? new Uint8Array()),
  ).toEqual(
    new BinaryWebSocketFrame(
      server.message(seen.packets[0]) ?? new Uint8Array(),
    ),
  )
})

test('reads and writes what another MessagePack library does', (): void => {
  const edges = [0x7f, 0x80, 0xff, 0x100, 0xffff, 0x10000, 0xffffffff]
  const numbers = edges.flatMap((value: number): number[] => [value, -value])
  const values: unknown[] = [
    0,
    ...numbers,
    -0x20,
    -0x21,
    0x100000000,
    -0x80000001,
    Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER,
    0.5,
    -1e300,
    2n ** 63n,
    -(2n ** 63n),
    true,
    false,
    null,
    ...[0, 31, 32, 255, 256, 70_000].map((size: number): string =>
      'a'.repeat(size),
    ),
    'é'.repeat(11),
    'é'.repeat(16),
    '😀 <&> \u0000',
    new Uint8Array([1, 2, 3]),
    new Uint8Array(300),
    Array.from({ length: 20 }, (_: unknown, index: number): number => index),
    { a: 1, b: [true, null], c: { d: 'e' } },
    Object.fromEntries(
      Array.from(
        { length: 20 },
        (_: unknown, index: number): [string, number] => [
          `key${String(index)}`,
          index,
        ],
      ),
    ),
  ]
  const reader = new MessagePackReader()
  const writer = new MessagePackWriter()

  for (const value of values) {
    const ours = writer.write(value)
    const theirs = encode(value, { useBigInt64: true })

    expect<unknown>([value, ours.length <= theirs.length]).toEqual([
      value,
      true,
    ])
    expect<unknown>(reader.read(theirs)).toEqual(value)
    expect<unknown>(decode(ours, { useBigInt64: true })).toEqual(value)
  }

  expect<unknown>(reader.read(encode({ 7: 'seven' }))).toEqual({ 7: 'seven' })
  expect<() => unknown>((): unknown =>
    reader.read(new Uint8Array([0x82, 0xa1, 0x61, 0x01, 0xa1, 0x61, 0x02])),
  ).toThrow('Key is repeated')

  const capped = new MessagePackWriter(16)
  expect<() => unknown>((): unknown =>
    capped.write({ text: 'a'.repeat(32) }),
  ).toThrow('Frame is too large')
})

test('compiles extended MessagePack types including map16, str32, bigints, tuples and maps', (): void => {
  const wide = MessagePackProtocol.of({
    length: 4,
    maxFrameLength: 128 * 1024,
  })
    .add<Sample>('sample', Sample)
    .add<Chat>('chat', Chat)

  const encodedSample = wide.encode(sample) ?? new Uint8Array()
  expect<unknown>(wide.decode(ByteBuf.wrap(encodedSample))).toEqual(sample)

  const bigString = 'x'.repeat(70_000)
  const bigPacket = Sample.of({ ...values, text: bigString })
  const bigWire = wide.encode(bigPacket) ?? new Uint8Array()
  expect<unknown>(wide.decode(ByteBuf.wrap(bigWire))).toEqual(bigPacket)

  const mediumAscii = Sample.of({ ...values, text: 'm'.repeat(48) })
  const mediumWire = wide.encode(mediumAscii) ?? new Uint8Array()
  expect<unknown>(wide.decode(ByteBuf.wrap(mediumWire))).toEqual(mediumAscii)
})

test('strips unknown MessagePack fields under strip mode and rejects duplicate and prototype keys', (): void => {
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

  const stripping = MessagePackProtocol.of({
    /**
     * Strip undeclared keys for forward compatibility
     */
    unknownFields: 'strip',
  }).add<Envelope>('env', Envelope)

  const known = Envelope.of({ name: 'ada', detail: Detail.of({ count: 5 }) })
  const canonical = stripping.encode(known) ?? new Uint8Array()
  expect<unknown>(stripping.decode(ByteBuf.wrap(canonical))).toEqual(known)

  const forward = encode({
    /**
     * Packet name
     */
    type: 'env',
    /**
     * Known string field
     */
    name: 'ada',
    /**
     * Unknown top-level field
     */
    future: 99,
    /**
     * Nested packet with unknown field
     */
    detail: {
      /**
       * Known nested count
       */
      count: 5,
      /**
       * Unknown nested field
       */
      extra: true,
    },
  })
  expect<unknown>(stripping.read(forward)).toEqual(known)

  const duplicate = new Uint8Array([
    0x83, 0xa4, 0x74, 0x79, 0x70, 0x65, 0xa3, 0x65, 0x6e, 0x76, 0xa4, 0x6e,
    0x61, 0x6d, 0x65, 0xa1, 0x61, 0xa4, 0x6e, 0x61, 0x6d, 0x65, 0xa1, 0x62,
  ])
  expect<() => unknown>((): unknown => stripping.read(duplicate)).toThrow(
    'Key is repeated',
  )

  for (const dangerous of ['__proto__', 'constructor', 'prototype']) {
    expect<() => unknown>((): unknown =>
      MessagePackProtocol.of({
        /**
         * Forbidden type tag key
         */
        key: dangerous,
      }),
    ).toThrow('Key is invalid')

    const encoder = new TextEncoder()
    const keyBytes = encoder.encode(dangerous)
    const body = new Uint8Array(
      1 + 5 + 4 + 5 + 4 + 1 + keyBytes.length + 1 + 7 + 1 + 6 + 1,
    )
    let at = 0
    body[at++] = 0x84
    body.set([0xa4, 0x74, 0x79, 0x70, 0x65, 0xa3, 0x65, 0x6e, 0x76], at)
    at += 9
    body.set([0xa4, 0x6e, 0x61, 0x6d, 0x65, 0xa3, 0x61, 0x64, 0x61], at)
    at += 9
    body[at++] = 0xa0 | keyBytes.length
    body.set(keyBytes, at)
    at += keyBytes.length
    body[at++] = 1
    body.set([0xa6, 0x64, 0x65, 0x74, 0x61, 0x69, 0x6c, 0x81], at)
    at += 8
    body.set([0xa5, 0x63, 0x6f, 0x75, 0x6e, 0x74, 5], at)
    expect<() => unknown>((): unknown => stripping.read(body)).toThrow(
      'Key is invalid',
    )
  }
})

test('stitches straddling MessagePack frames and ignores inherited keys in MessagePackWriter', (): void => {
  const protocol = MessagePackProtocol.of({ length: 2 }).add<Chat>('chat', Chat)
  const first = protocol.encode(Chat.of({ room: 1, text: 'one' }))
  const second = protocol.encode(Chat.of({ room: 2, text: 'two' }))
  if (first === null || second === null) {
    throw new Error('Chat packets did not encode')
  }

  const combined = joined(first, second)
  const channel = EmbeddedChannel.of(protocol.codec())
  channel.writeInbound(combined.subarray(0, 1))
  channel.writeInbound(combined.subarray(1))

  expect<Chat | null>(channel.readInbound<Chat>()).toEqual(
    Chat.of({ room: 1, text: 'one' }),
  )
  expect<Chat | null>(channel.readInbound<Chat>()).toEqual(
    Chat.of({ room: 2, text: 'two' }),
  )

  const writer = new MessagePackWriter()
  Object.defineProperty(Object.prototype, '__netifyTestProtoKey', {
    value: 'polluted',
    enumerable: true,
    configurable: true,
  })
  try {
    const encoded = writer.write({ room: 7 })
    expect<unknown>(decode(encoded)).toEqual({ room: 7 })
  } finally {
    delete (Object.prototype as Record<string, unknown>)['__netifyTestProtoKey']
  }
})

test('enforces container nesting depth in compiled MessagePack byte readers', (): void => {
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
   * Recursive node holding nested children in a map
   * @class
   */
  class MapNode {
    /**
     * Wire schema populated below for recursion
     */
    public static schema: Schema = Schema.of({})

    /**
     * Named child nodes
     */
    public readonly entries: ReadonlyMap<string, MapNode>

    /**
     * @param entries named child nodes
     */
    public constructor(entries: ReadonlyMap<string, MapNode>) {
      this.entries = entries
    }

    /**
     * Builds a node from decoded fields
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): MapNode {
      return new MapNode(
        (values['entries'] as ReadonlyMap<string, MapNode> | undefined) ??
          new Map<string, MapNode>(),
      )
    }
  }
  MapNode.schema = Schema.of({
    entries: Field.map<string, MapNode>(
      Field.string({ max: 8 }),
      Field.packet<MapNode>(MapNode),
    ),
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

  const deepProtocol = MessagePackProtocol.of({
    /**
     * Allow large frames to test depth rejection directly
     */
    maxFrameLength: 100_000,
  })
    .add<ListNode>('list', ListNode)
    .add<MapNode>('map', MapNode)
    .add<TupleNode>('tuple', TupleNode)

  let listObj: { readonly children: readonly unknown[] } = { children: [] }
  for (let index = 0; index < 140; index++) {
    listObj = { children: [listObj] }
  }

  const deepList = encode(
    { type: 'list', children: [listObj] },
    {
      /**
       * Allow building a deep payload past the decoder limit
       */
      maxDepth: 400,
    },
  )
  expect<() => object>((): object => deepProtocol.read(deepList)).toThrow(
    'Packet is too deep',
  )

  let mapObj: { readonly entries: Record<string, unknown> } = { entries: {} }
  for (let index = 0; index < 140; index++) {
    mapObj = { entries: { k: mapObj } }
  }

  const deepMap = encode(
    { type: 'map', entries: { k: mapObj } },
    {
      /**
       * Allow building a deep payload past the decoder limit
       */
      maxDepth: 400,
    },
  )
  expect<() => object>((): object => deepProtocol.read(deepMap)).toThrow(
    'Packet is too deep',
  )

  let tupleObj: { readonly pair: readonly [number, unknown] } | null = null
  for (let index = 0; index < 140; index++) {
    tupleObj = { pair: [1, tupleObj] }
  }

  const deepTuple = encode(
    { type: 'tuple', pair: [1, tupleObj] },
    {
      /**
       * Allow building a deep payload past the decoder limit
       */
      maxDepth: 400,
    },
  )
  expect<() => object>((): object => deepProtocol.read(deepTuple)).toThrow(
    'Packet is too deep',
  )
})

test('reads packets with optionals left out straight off the bytes', (): void => {
  /**
   * Optionals at both ends of a nested packet
   * @class
   */
  class Tag extends Packet.of({
    colour: Field.optional<string>(Field.string()),
    id: Field.uint8(),
    note: Field.optional<string>(Field.string()),
  }) {}

  /**
   * Optionals at every level
   * @class
   */
  class Profile extends Packet.of({
    title: Field.optional<string>(Field.string()),
    level: Field.uint8(),
    tag: Field.packet<Tag>(Tag),
    kind: Field.discriminated('kind', { tag: Tag, chat: Chat }),
    guild: Field.optional<number>(Field.uint8()),
  }) {}

  const protocol = MessagePackProtocol.of().add<Profile>('profile', Profile)
  const reader = spyOn(MessagePackReader.prototype, 'readRange')
  const cases: readonly (readonly [object, object, object])[] = [
    [{}, { id: 1 }, { id: 2 }],
    [{ title: 'sir' }, { colour: 'red', id: 1 }, { id: 2, note: 'x' }],
    [{ guild: 3 }, { id: 1, note: null }, { colour: 'red', id: 2, note: 'x' }],
  ]

  for (const [top, tag, kind] of cases) {
    const { title = null, guild = null } = top as Partial<Profile>
    const raw = {
      type: 'profile',
      ...(title === null ? {} : { title }),
      level: 9,
      tag,
      kind: { kind: 'tag', ...kind },
      ...(guild === null ? {} : { guild }),
    }
    const blank = { colour: null, note: null }

    expect<object>(protocol.read(encode(raw))).toEqual(
      Profile.from({
        title,
        level: 9,
        tag: Tag.from({ ...blank, ...tag }),
        kind: Tag.from({ ...blank, ...kind }),
        guild,
      }),
    )
  }

  expect<number>(reader.mock.calls.length).toBe(0)
  reader.mockRestore()

  const whole = { type: 'profile', level: 9, tag: { id: 1 } }
  expect<() => object>((): object => protocol.read(encode(whole))).toThrow(
    'Field is missing',
  )
  expect<() => object>((): object =>
    protocol.read(
      encode({ ...whole, kind: { kind: 'tag', id: 2, other: null } }),
    ),
  ).toThrow('Field is unknown')
})
