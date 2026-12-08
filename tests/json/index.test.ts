import { expect, test } from 'bun:test'

import {
  ByteBuf,
  Channel,
  WebSocketBootstrap,
  type WebSocketChannel,
} from '@netifyjs/netify'

import {
  Field,
  JsonProtocol,
  Opened,
  Packet,
  PacketDispatcher,
  on,
  when,
  type PacketGroup,
  type Session,
  type TextCodec,
  type TextFrameCodec,
} from '../../src/index.ts'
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
