import { afterEach, expect, test } from 'bun:test'
import {
  AttributeKey,
  InboundHandlerAdapter,
  PeerDisconnected,
  ReliableBootstrap,
  ReliableMessage,
  type ChannelHandler,
  type DatagramChannel,
  type HandlerContext,
  type ReliableClient,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Closed,
  Field,
  Opened,
  Packet,
  PacketDispatcher,
  Refused,
  ReliableCodec,
  on,
  when,
  type PacketGroup,
  type PacketLanes,
  type Role,
  type Session,
} from '../../../src/index.ts'
import { Chat } from '../../fixtures/packets/index.ts'

const hostname = '127.0.0.1'
const channels: DatagramChannel[] = []

/**
 * A step somewhere, fine to lose
 * @class
 */
class Move extends Packet.of({ x: Field.int16(), y: Field.int16() }) {}

const protocol = BinaryProtocol.of({ length: 2, opcode: 1 })
  .add<Chat>(1, Chat)
  .add<Move>(2, Move)

const lanes: PacketLanes = {
  /**
   * Moves go out unreliable
   */
  lanes: new Map([[Move, 1]]),
}

/**
 * Everyone connected, shouting to each other
 * @class
 */
class Room {
  /**
   * Whoever is connected
   */
  public readonly group: PacketGroup

  /**
   * Opened and Closed in order
   */
  public readonly events: string[]

  /**
   * Starts empty
   */
  public constructor() {
    this.group = protocol.group<unknown>()
    this.events = []
  }

  /**
   * Lets a peer in
   * @param session the new peer
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    this.group.add(session)
    this.events.push('opened')
  }

  /**
   * Notes a peer leaving
   */
  @when<Closed>(Closed)
  public closed(): void {
    this.events.push('closed')
  }

  /**
   * Shouts a line to everyone
   * @param session who said it
   * @param packet their line
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    this.group.send(
      Chat.of({ room: packet.room, text: packet.text.toUpperCase() }),
    )
  }

  /**
   * Sends a move straight back
   * @param session who moved
   * @param packet where to
   */
  @on<Move>(Move)
  public move(session: Session, packet: Move): void {
    session.send(packet)
  }
}

/**
 * Keeps the lane of every message a client gets
 * @class
 */
class Lanes extends InboundHandlerAdapter {
  /**
   * Opcode and lane of each message
   */
  public readonly seen: string[]

  /**
   * Whether the server hung up
   */
  public dropped: boolean

  /**
   * Starts with nothing seen
   */
  public constructor() {
    super()

    this.seen = []
    this.dropped = false
  }

  /**
   * Notes the lane down
   * @param context passes the message on
   * @param message a reliable message
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (message instanceof ReliableMessage) {
      this.seen.push(
        `${String(message.content.getUint8(2))}@${String(message.lane)}`,
      )
    }

    context.fireChannelRead(message)
  }

  /**
   * Notes the server hanging up
   * @param context passes the event on
   * @param event a peer event
   */
  public override userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): void {
    if (event instanceof PeerDisconnected) this.dropped = true
    context.fireUserEventTriggered(event)
  }
}

/**
 * Keeps every packet a client gets
 * @class
 */
class Inbox {
  /**
   * Lines and moves in arrival order
   */
  public readonly packets: string[]

  /**
   * Starts empty
   */
  public constructor() {
    this.packets = []
  }

  /**
   * Notes a line
   * @param session the server
   * @param packet its line
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    this.packets.push(packet.text)
  }

  /**
   * Notes a move
   * @param session the server
   * @param packet where to
   */
  @on<Move>(Move)
  public move(session: Session, packet: Move): void {
    this.packets.push(`${String(packet.x)},${String(packet.y)}`)
  }
}

/**
 * A connected client with its own codec
 * @class
 */
class Player {
  /**
   * Lanes the messages came in on
   */
  public readonly lanes: Lanes

  /**
   * Packets it got
   */
  public readonly inbox: Inbox

  /**
   * The connection underneath
   */
  public readonly client: ReliableClient

  /**
   * The server, as this client sees it
   */
  public readonly server: Session

  /**
   * @param lanes lanes the messages came in on
   * @param inbox packets it got
   * @param client the connection underneath
   */
  private constructor(lanes: Lanes, inbox: Inbox, client: ReliableClient) {
    const codec = ReliableCodec.on(client.channel)
    if (codec === null) throw new Error('Codec is missing')

    this.lanes = lanes
    this.inbox = inbox
    this.client = client
    this.server = codec.session<unknown>(client.channel, client.peer)
  }

  /**
   * Connects to a server
   * @param port where the server listens
   */
  public static async join(port: number): Promise<Player> {
    const seen = new Lanes()
    const inbox = new Inbox()
    const client = await new ReliableBootstrap()
      .handler((channel: DatagramChannel): void => {
        channel.pipeline
          .addLast<Lanes>('lanes', seen)
          .addLast<ChannelHandler>('codec', protocol.reliable(lanes))
          .addLast<PacketDispatcher>(
            'dispatcher',
            PacketDispatcher.of().add<Inbox>(inbox),
          )
      })
      .connect({ hostname, port })

    channels.push(client.channel)
    return new Player(seen, inbox, client)
  }
}

afterEach(async (): Promise<void> => {
  await Promise.allSettled(
    channels
      .splice(0)
      .map((channel: DatagramChannel): Promise<void> => channel.close()),
  )
})

test('gives each peer a session, sends each packet class on its lane and hangs up on junk', async (): Promise<void> => {
  const room = new Room()
  const codec = protocol.reliable(lanes)
  const server = await new ReliableBootstrap()
    .handler((channel: DatagramChannel): void => {
      channel.pipeline
        .addLast<ReliableCodec>('codec', codec)
        .addLast<PacketDispatcher>(
          'dispatcher',
          PacketDispatcher.of().add<Room>(room),
        )
    })
    .bind({ hostname })
  channels.push(server.channel)

  const port = server.channel.localAddress.port
  const ada = await Player.join(port)
  const bob = await Player.join(port)
  while (room.group.size < 2) await Bun.sleep(5)

  ada.server.send(Chat.of({ room: 1, text: 'hi' }))
  ada.server.send(Move.of({ x: 3, y: -4 }))
  while (ada.inbox.packets.length < 2 || bob.inbox.packets.length < 1) {
    await Bun.sleep(5)
  }

  expect<string[]>(ada.inbox.packets.toSorted()).toEqual(['3,-4', 'HI'])
  expect<string[]>(ada.lanes.seen.toSorted()).toEqual(['1@0', '2@1'])
  expect<string[]>(bob.inbox.packets).toEqual(['HI'])

  bob.client.peer.send(0, new Uint8Array([0, 1, 9]))
  while (!bob.lanes.dropped || room.group.size > 1) await Bun.sleep(5)

  expect<number>(codec.refused).toBe(1)
  expect<string[]>(room.events).toEqual(['opened', 'opened', 'closed'])
  expect<boolean>(server.channel.isActive).toBe(true)
})

/**
 * Notes how each handshake ended
 * @class
 */
class Door {
  /**
   * Outcomes in order
   */
  public readonly outcomes: string[]

  /**
   * Starts with none
   */
  public constructor() {
    this.outcomes = []
  }

  /**
   * Notes the agreed version
   * @param session the connection
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    this.outcomes.push(`opened ${String(session.version)}`)
  }

  /**
   * Notes being turned away
   * @param session the connection
   * @param packet why
   */
  @when<Refused>(Refused)
  public refused(session: Session, packet: Refused): void {
    this.outcomes.push(packet.reason)
  }
}

/**
 * A reliable UDP end speaking one version
 * @param role which end
 * @param version the version it speaks
 * @param door where outcomes go
 */
const versioned = (
  role: Role,
  version: number,
  door: Door,
): ReliableBootstrap =>
  new ReliableBootstrap().handler((channel: DatagramChannel): void => {
    const protocol = BinaryProtocol.of({ length: 2, opcode: 1, role })
      .add<Chat>(1, Chat)
      .versioned({ version })

    channel.pipeline
      .addLast<ReliableCodec>('codec', protocol.reliable())
      .addLast<PacketDispatcher>(
        'dispatcher',
        PacketDispatcher.of().add<Door>(door),
      )
  })

test('agrees on a version with each reliable UDP peer', async (): Promise<void> => {
  const lobby = new Door()
  const server = await versioned('server', 2, lobby).bind({ hostname })
  channels.push(server.channel)

  const port = server.channel.localAddress.port
  const fresh = new Door()
  const stale = new Door()
  for (const [door, version] of [
    [fresh, 2],
    [stale, 1],
  ] as const) {
    const client = await versioned('client', version, door).connect({
      hostname,
      port,
    })
    channels.push(client.channel)
  }

  while (fresh.outcomes.length < 1 || stale.outcomes.length < 1) {
    await Bun.sleep(5)
  }

  expect<string[]>(fresh.outcomes).toEqual(['opened 2'])
  expect<string[]>(stale.outcomes).toEqual(['Version is too old'])
  expect<string[]>(lobby.outcomes).toEqual(['opened 2'])
})

test('serializes arriving reliable UDP packets behind async Opened listeners', async (): Promise<void> => {
  const order: string[] = []
  const gate = Promise.withResolvers<undefined>()

  /**
   * Waits during Opened before handling packets
   * @class
   */
  class SlowDoor {
    /**
     * Delays setup asynchronously
     */
    @when<Opened>(Opened)
    public async opened(): Promise<void> {
      order.push('open-start')
      await gate.promise
      order.push('open-end')
    }

    /**
     * Notes a line after setup finishes
     * @param session the peer
     * @param packet their line
     */
    @on<Chat>(Chat)
    public chat(session: Session, packet: Chat): void {
      order.push(`chat:${packet.text}`)
    }
  }

  const server = await new ReliableBootstrap()
    .handler((channel: DatagramChannel): void => {
      channel.pipeline
        .addLast<ReliableCodec>('codec', protocol.reliable(lanes))
        .addLast<PacketDispatcher>(
          'dispatcher',
          PacketDispatcher.of().add<SlowDoor>(new SlowDoor()),
        )
    })
    .bind({ hostname })
  channels.push(server.channel)

  const player = await Player.join(server.channel.localAddress.port)
  while (order.length < 1) await Bun.sleep(5)

  player.server.send(Chat.of({ room: 1, text: 'first' }))
  player.server.send(Chat.of({ room: 1, text: 'second' }))
  await Bun.sleep(20)
  expect<string[]>(order).toEqual(['open-start'])

  gate.resolve(undefined)
  while (order.length < 4) await Bun.sleep(5)

  expect<string[]>(order).toEqual([
    'open-start',
    'open-end',
    'chat:first',
    'chat:second',
  ])
})

test('isolates session attributes per reliable UDP peer and delivers sendMany batches', async (): Promise<void> => {
  const tagKey = new AttributeKey<string>('tag')
  const seenTags: string[] = []
  let nextPeer = 1

  /**
   * Tags each peer session independently and replies with sendMany
   * @class
   */
  class PeerEcho {
    /**
     * Assigns a distinct per-session attribute to each peer
     * @param session connected peer session
     */
    @when<Opened>(Opened)
    public opened(session: Session): void {
      session.attributes.set<string>(tagKey, `peer-${String(nextPeer++)}`)
    }

    /**
     * Replies with two chat packets via sendMany
     * @param session peer that sent the packet
     * @param packet incoming chat line
     */
    @on<Chat>(Chat)
    public chat(session: Session, packet: Chat): void {
      const tag = session.attributes.get<string>(tagKey) ?? 'missing'
      seenTags.push(`${tag}:${packet.text}`)
      session.sendMany([
        Chat.of({ room: packet.room, text: `${tag}:1` }),
        Chat.of({ room: packet.room, text: `${tag}:2` }),
      ])
    }
  }

  const server = await new ReliableBootstrap()
    .handler((channel: DatagramChannel): void => {
      channel.pipeline
        .addLast<ReliableCodec>('codec', protocol.reliable(lanes))
        .addLast<PacketDispatcher>(
          'dispatcher',
          PacketDispatcher.of<unknown>().add<PeerEcho>(new PeerEcho()),
        )
    })
    .bind({ hostname })
  channels.push(server.channel)

  const port = server.channel.localAddress.port
  const alpha = await Player.join(port)
  const beta = await Player.join(port)
  await Bun.sleep(20)

  alpha.server.send(Chat.of({ room: 1, text: 'a' }))
  beta.server.send(Chat.of({ room: 1, text: 'b' }))
  while (alpha.inbox.packets.length < 2 || beta.inbox.packets.length < 2) {
    await Bun.sleep(5)
  }

  expect<string[]>(seenTags.toSorted()).toEqual(['peer-1:a', 'peer-2:b'])
  expect<string[]>(alpha.inbox.packets).toEqual(['peer-1:1', 'peer-1:2'])
  expect<string[]>(beta.inbox.packets).toEqual(['peer-2:1', 'peer-2:2'])
})
