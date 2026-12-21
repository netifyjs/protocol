import { afterEach, expect, test } from 'bun:test'
import {
  DatagramBootstrap,
  type Channel,
  type ChannelHandler,
  type DatagramChannel,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  type DatagramCodec,
  PacketDispatcher,
  on,
  type Session,
} from '../../../src/index.ts'
import { Chat, Echo } from '../../fixtures/packets/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

const hostname = '127.0.0.1'
const channels: DatagramChannel[] = []

/**
 * Keeps every line the server says back
 * @class
 */
class Heard {
  /**
   * Lines in arrival order
   */
  public readonly lines: string[]

  /**
   * Starts with nothing heard
   */
  public constructor() {
    this.lines = []
  }

  /**
   * Notes the line down
   * @param session the server, as the client sees it
   * @param packet its line
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    this.lines.push(packet.text)
  }
}

/**
 * Binds or connects a UDP socket with a codec and dispatcher on it
 * @param codec the protocol's datagram codec
 * @param handler what the packets go to
 * @param remotePort where a client sends, or null for a server
 */
const open = async (
  codec: DatagramCodec,
  handler: object,
  remotePort: number | null,
): Promise<DatagramChannel> => {
  const bootstrap = new DatagramBootstrap()
    .options({
      /**
       * Keeps failures out of the test output
       */
      logger: new Notes(),
    })
    .handler((channel: Channel): void => {
      channel.pipeline
        .addLast<ChannelHandler>('codec', codec)
        .addLast<PacketDispatcher>(
          'dispatcher',
          PacketDispatcher.of().add<object>(handler),
        )
    })
  const channel =
    remotePort === null
      ? await bootstrap.bind({ hostname })
      : await bootstrap.connect({
          hostname,
          remoteHostname: hostname,
          remotePort,
        })

  channels.push(channel)
  return channel
}

afterEach(async (): Promise<void> => {
  await Promise.allSettled(
    channels
      .splice(0)
      .map((channel: Channel): Promise<void> => channel.close()),
  )
})

test('answers each datagram and drops the ones that do not read', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Chat>(
    1,
    Chat,
  )
  const codec = protocol.datagram()
  const server = await open(codec, new Echo(), null)
  const heard = new Heard()
  const client = await open(
    protocol.datagram(),
    heard,
    server.localAddress.port,
  )

  const chat = protocol.encode(Chat.of({ room: 1, text: 'hi' }))
  if (chat === null) throw new Error('Chat is unknown')

  client.writeAndFlush(new Uint8Array([0, 1, 9]))
  client.writeAndFlush(new Uint8Array([...chat, 0]))
  client.writeAndFlush(Chat.of({ room: 1, text: 'hello' }))
  while (heard.lines.length < 1) await Bun.sleep(5)

  expect<string[]>(heard.lines).toEqual(['HELLO'])
  expect<number>(codec.refused).toBe(2)
  expect<boolean>(server.isActive).toBe(true)
})
