import { expect, test } from 'bun:test'
import {
  EmbeddedChannel,
  ReliableBootstrap,
  type DatagramChannel,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Closed,
  JsonProtocol,
  Opened,
  PacketDispatcher,
  Refused,
  on,
  when,
  type HandshakeOptions,
  type Protocol,
  type ReliableCodec,
  type Session,
} from '../../../src/index.ts'
import { Chat } from '../../fixtures/packets/index.ts'
import { TestProxy } from '../../fixtures/proxy/index.ts'

/**
 * Notes what each end of a connection sees
 * @class
 */
class Diary {
  /**
   * Events and lines in order
   */
  public readonly entries: string[]

  /**
   * Starts blank
   */
  public constructor() {
    this.entries = []
  }

  /**
   * Notes the agreed terms
   * @param session the connection
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    const features = [...session.features].join(' ')
    this.entries.push(`opened ${String(session.version)} ${features}`.trim())
  }

  /**
   * Notes the hang up
   */
  @when<Closed>(Closed)
  public closed(): void {
    this.entries.push('closed')
  }

  /**
   * Notes being turned away
   * @param session the connection
   * @param packet why
   */
  @when<Refused>(Refused)
  public refused(session: Session, packet: Refused): void {
    this.entries.push(
      `refused ${packet.reason} ${String(packet.oldest)} ${String(packet.newest)}`,
    )
  }

  /**
   * Notes a line and shouts it back on the server
   * @param session the connection
   * @param packet the line
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    this.entries.push(packet.text)
    if (packet.text === packet.text.toLowerCase()) {
      session.send(
        Chat.of({ room: packet.room, text: packet.text.toUpperCase() }),
      )
    }
  }
}

/**
 * A JSON protocol for one end
 * @param role which end
 * @param terms versions and features it speaks, or null
 */
const json = (
  role: 'server' | 'client',
  terms: HandshakeOptions | null,
): Protocol => {
  const protocol = JsonProtocol.of({ role }).add<Chat>('chat', Chat)
  return terms === null ? protocol : protocol.versioned(terms)
}

/**
 * Both ends of a connection, with what each one saw
 * @class
 */
class Link {
  /**
   * The client end
   */
  public readonly client: EmbeddedChannel

  /**
   * The server end
   */
  public readonly server: EmbeddedChannel

  /**
   * What the client saw
   */
  public readonly heard: Diary

  /**
   * What the server saw
   */
  public readonly said: Diary

  /**
   * Connects a client to a server
   * @param client the client's protocol
   * @param server the server's protocol
   */
  public constructor(client: Protocol, server: Protocol) {
    this.heard = new Diary()
    this.said = new Diary()
    this.server = EmbeddedChannel.of(
      server.codec(),
      PacketDispatcher.of().add<Diary>(this.said),
    )
    this.client = EmbeddedChannel.of(
      client.codec(),
      PacketDispatcher.of().add<Diary>(this.heard),
    )
  }

  /**
   * Carries bytes both ways till both ends go quiet
   */
  public async pump(): Promise<void> {
    for (;;) {
      const up = this.client.readOutbound()
      const down = this.server.readOutbound()
      if (up === null && down === null) break

      if (up !== null && this.server.isActive) this.server.writeInbound(up)
      if (down !== null && this.client.isActive) this.client.writeInbound(down)
    }

    await this.client.settle()
    await this.server.settle()
  }
}

test('agrees on the newest shared version and features before anything else', async (): Promise<void> => {
  const link = new Link(
    json('client', { version: 3, oldest: 2, features: ['replay', 'zstd'] }),
    json('server', { version: 4, oldest: 2, features: ['replay', 'voice'] }),
  )

  const hello = link.client.outboundMessages[0] ?? new Uint8Array()
  expect<unknown>(JSON.parse(new TextDecoder().decode(hello))).toEqual({
    type: '_hello',
    newest: 3,
    oldest: 2,
    features: ['replay', 'zstd'],
  })
  expect<string[]>(link.heard.entries).toEqual([])

  await link.pump()
  link.client.writeOutbound(Chat.of({ room: 1, text: 'hi' }))
  await link.pump()
  await link.client.close()
  await link.pump()

  expect<string[]>(link.heard.entries).toEqual([
    'opened 3 replay',
    'HI',
    'closed',
  ])
  expect<string[]>(link.said.entries).toEqual(['opened 3 replay', 'hi'])
})

test('turns away clients outside its versions and hangs up', async (): Promise<void> => {
  const old = new Link(
    json('client', { version: 1 }),
    json('server', { version: 4, oldest: 2 }),
  )
  await old.pump()

  expect<string[]>(old.heard.entries).toEqual([
    'refused Version is too old 2 4',
  ])
  expect<string[]>(old.said.entries).toEqual([])
  expect<boolean>(old.server.isActive).toBe(false)
  expect<boolean>(old.client.isActive).toBe(false)

  const ahead = new Link(
    json('client', { version: 9, oldest: 5 }),
    json('server', { version: 4, oldest: 2 }),
  )
  await ahead.pump()

  expect<string[]>(ahead.heard.entries).toEqual([
    'refused Version is too new 2 4',
  ])
})

test('refuses a client that skips the hello', async (): Promise<void> => {
  const link = new Link(json('client', null), json('server', { version: 1 }))
  link.client.writeOutbound(Chat.of({ room: 1, text: 'hi' }))
  link.server.writeInbound(link.client.readOutbound() ?? new Uint8Array())
  await link.server.settle()

  const refusal = link.server.readOutbound() ?? new Uint8Array()
  expect<string>(new TextDecoder().decode(refusal)).toBe(
    '{"type":"_refused","reason":"Hello is missing","oldest":1,"newest":1}\n',
  )
  expect<string[]>(link.said.entries).toEqual([])
  expect<boolean>(link.server.isActive).toBe(false)
})

test('hangs up on a second hello', async (): Promise<void> => {
  const link = new Link(
    json('client', { version: 1 }),
    json('server', { version: 1 }),
  )
  await link.pump()

  const again = new TextEncoder().encode(
    '{"type":"_hello","newest":1,"oldest":1,"features":[]}\n',
  )

  expect<() => void>((): void => {
    link.server.writeInbound(again)
  }).toThrow('Handshake is repeated')
  await link.pump()
  expect<string[]>(link.said.entries).toEqual(['opened 1', 'closed'])
})

test('keeps the top opcodes for the handshake and checks the terms', (): void => {
  const binary = BinaryProtocol.of({
    length: 2,
    opcode: 1,
    role: 'client',
  }).versioned({
    version: 2,
  })

  expect<() => void>((): void => {
    binary.add<Chat>(255, Chat)
  }).toThrow('Opcode is taken')
  expect<() => void>((): void => {
    binary.versioned({ version: 2 })
  }).toThrow('Protocol is already versioned')
  expect<() => void>((): void => {
    BinaryProtocol.of({ length: 2, opcode: 1 }).versioned({
      version: 2,
      oldest: 3,
    })
  }).toThrow('Oldest version is invalid')
  expect<() => void>((): void => {
    BinaryProtocol.of({ length: 2, opcode: 1 }).versioned({
      version: 1,
      features: ['Big One'],
    })
  }).toThrow('Feature is invalid')
})

/**
 * Talks to each player straight away
 * @class
 */
class Host {
  /**
   * @param session who joined
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    for (let index = 0; index < 100; index++) {
      session.send(Chat.of({ room: index, text: 'hi' }))
    }
  }
}

/**
 * Notes how a client's connection goes
 * @class
 */
class Guest {
  /**
   * Whether the welcome came before every packet
   */
  public ordered = true

  /**
   * Packets heard
   */
  public heard = 0

  /**
   * Whether the connection opened
   */
  public ready = false

  /**
   * The server said welcome
   */
  @when<Opened>(Opened)
  public opened(): void {
    this.ready = true
  }

  /**
   * A line from the server
   */
  @on<Chat>(Chat)
  public chat(): void {
    this.heard += 1
    if (!this.ready) this.ordered = false
  }
}

test('packets that overtake the welcome wait for it', async () => {
  const build = (role: 'client' | 'server'): BinaryProtocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 })
      .add<Chat>(1, Chat)
      .versioned({ version: 1 })
  const open = (
    protocol: BinaryProtocol,
    dispatcher: PacketDispatcher,
  ): ReliableBootstrap =>
    new ReliableBootstrap().handler((channel: DatagramChannel): void => {
      channel.pipeline
        .addLast<ReliableCodec>(
          'codec',
          protocol.reliable({ lanes: new Map([[Chat, 1]]) }),
        )
        .addLast<PacketDispatcher>('dispatcher', dispatcher)
    })

  const server = await open(
    build('server'),
    PacketDispatcher.of().add<Host>(new Host()),
  ).bind({ hostname: '127.0.0.1', port: 0 })
  const proxy = await TestProxy.udp(server.channel.localAddress.port, {
    loss: 0,
    jitter: 15,
  })

  const guests = await Promise.all(
    Array.from({ length: 20 }, async (): Promise<[Guest, DatagramChannel]> => {
      const guest = new Guest()
      const { channel } = await open(
        build('client'),
        PacketDispatcher.of().add<Guest>(guest),
      ).connect({ hostname: '127.0.0.1', port: proxy.port })
      return [guest, channel]
    }),
  )
  await Bun.sleep(700)

  for (const [guest, channel] of guests) {
    expect(channel.isActive).toBe(true)
    expect(guest.ready).toBe(true)
    expect(guest.ordered).toBe(true)
    expect(guest.heard).toBe(100)
    await channel.close()
  }

  proxy.close()
  await server.channel.close()
})
