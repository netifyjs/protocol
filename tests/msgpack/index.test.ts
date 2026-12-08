import { expect, test } from 'bun:test'

import {
  BinaryWebSocketFrame,
  ByteBuf,
  Channel,
  ContinuationWebSocketFrame,
  InboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'
import { decode, encode } from '@msgpack/msgpack'

import {
  MessagePackProtocol,
  type MessagePackFrameCodec,
} from '../../src/index.ts'
import { MessagePackReader } from '../../src/msgpack/reader/index.ts'
import { MessagePackWriter } from '../../src/msgpack/writer/index.ts'
import {
  Chat,
  Sample,
  joined,
  sample,
  serve,
  trickle,
} from '../fixtures/packets/index.ts'
import { Notes } from '../fixtures/tally/index.ts'
import { Wire } from '../fixtures/wire/index.ts'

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
})
