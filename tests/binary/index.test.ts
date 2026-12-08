import { expect, test } from 'bun:test'

import {
  ByteBuf,
  WebSocketBootstrap,
  type WebSocketChannel,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  Packet,
  PacketDispatcher,
  type BinaryFrameCodec,
} from '../../src/index.ts'
import {
  Chat,
  Echo,
  Sample,
  joined,
  sample,
  values,
  serve,
  trickle,
} from '../fixtures/packets/index.ts'
import { Notes } from '../fixtures/tally/index.ts'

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
