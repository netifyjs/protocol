import { afterEach, expect, test } from 'bun:test'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

import {
  Bootstrap,
  EmbeddedChannel,
  ReconnectingClient,
  ServerBootstrap,
  ShardLink,
  ShardMap,
  type Channel,
  type ChannelHandler,
  type ReliablePeer,
  type ServerChannel,
} from '@netifyjs/netify'

import {
  Arrival,
  Arrive,
  Closed,
  Field,
  JsonProtocol,
  MemoryLimitStore,
  Move,
  Moved,
  Opened,
  Packet,
  PacketDispatcher,
  Session,
  on,
  when,
  type PlayerMove,
} from '../../../src/index.ts'
import { ArrivalStrikes } from '../../../src/shards/handoff/strikes/index.ts'
import { Chat } from '../../fixtures/packets/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'
import { TestPorts } from '../../fixtures/ports/index.ts'

/**
 * Someone giving their name
 * @class
 */
class Login extends Packet.of({ name: Field.string({ max: 16 }) }) {}

/**
 * Asking to go to another shard
 * @class
 */
class Travel extends Packet.of({ shard: Field.uint8() }) {}

/**
 * Who's playing
 */
type Player = {
  /**
   * Name they play under
   */
  readonly name: string

  /**
   * Health left
   */
  readonly health: number
}

/**
 * One shard's side of the game
 * @class
 */
class Door {
  /**
   * Which shard it's on
   */
  private readonly shard: number

  /**
   * What every shard saw, shared
   */
  private readonly seen: string[]

  /**
   * @param shard which shard it's on
   * @param seen what every shard saw
   */
  public constructor(shard: number, seen: string[]) {
    this.shard = shard
    this.seen = seen
  }

  /**
   * Logs a player in
   * @param session the connection
   * @param packet their name
   */
  @on<Login>(Login)
  public login(session: Session<Player>, packet: Login): void {
    session.user = { name: packet.name, health: 7 }
  }

  /**
   * Sends a player to another shard
   * @param session who's going
   * @param packet where to
   */
  @on<Travel>(Travel)
  public travel(session: Session<Player>, packet: Travel): void {
    void session.move(packet.shard)
  }

  /**
   * Notes a player landing
   * @param session who landed
   */
  @when<Moved>(Moved)
  public moved(session: Session<Player>): void {
    const player = session.user
    this.seen.push(
      `${String(this.shard)} moved ${player?.name ?? ''} ${String(player?.health)}`,
    )
  }

  /**
   * Notes a player leaving
   * @param session who left
   */
  @when<Closed>(Closed)
  public closed(session: Session<Player>): void {
    this.seen.push(`${String(this.shard)} closed ${String(session.moving)}`)
  }

  /**
   * Answers a line with who said it
   * @param session who said it
   * @param packet the line
   */
  @on<Chat>(Chat)
  public chat(session: Session<Player>, packet: Chat): void {
    session.send(
      Chat.of({
        room: this.shard,
        text: `${session.user?.name ?? ''}: ${packet.text}`,
      }),
    )
  }
}

/**
 * The game client's side
 * @class
 */
class Traveller {
  /**
   * What it saw
   */
  public readonly seen: string[]

  /**
   * Settles once a line comes back
   */
  public readonly answered: PromiseWithResolvers<undefined>

  /**
   * Starts with nothing seen
   */
  public constructor() {
    this.seen = []
    this.answered = Promise.withResolvers<undefined>()
  }

  /**
   * Logs in and asks to move
   * @param session the first shard
   */
  @when<Opened>(Opened)
  public opened(session: Session): void {
    this.seen.push('opened')
    session.send(Login.of({ name: 'ben' }))
    session.send(Travel.of({ shard: 1 }))
  }

  /**
   * Says something on the new shard
   * @param session the new shard
   */
  @when<Moved>(Moved)
  public moved(session: Session): void {
    this.seen.push('moved')
    session.send(Chat.of({ room: 0, text: 'hi' }))
  }

  /**
   * Notes the answer
   * @param session the shard
   * @param packet what came back
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    this.seen.push(`${String(packet.room)} ${packet.text}`)
    this.answered.resolve(undefined)
  }
}

/**
 * The game's packets for one end
 * @param role which end
 */
const game = (role: 'server' | 'client'): JsonProtocol =>
  JsonProtocol.of({ role })
    .add<Login>('login', Login)
    .add<Travel>('travel', Travel)
    .add<Chat>('chat', Chat)

const servers: ServerChannel[] = []
const links: ShardLink[] = []
const clients: ReconnectingClient[] = []

afterEach(async (): Promise<void> => {
  await Promise.all(
    clients.splice(0).map((client: ReconnectingClient) => client.stop()),
  )
  await Promise.all(
    servers.splice(0).map((server: ServerChannel) => server.close()),
  )
  await Promise.all(links.splice(0).map((link: ShardLink) => link.close()))
})

/**
 * Two linked shards on fresh ports
 */
const shards = async (): Promise<[ShardLink, ShardLink, ShardMap]> => {
  const base = await new TestPorts().take()
  const peers = [
    { hostname: '127.0.0.1', port: base },
    { hostname: '127.0.0.1', port: base + 1 },
  ]
  const first = await ShardLink.open({ id: 0, peers })
  const second = await ShardLink.open({ id: 1, peers })
  links.push(first, second)

  return [first, second, new ShardMap({ count: 2, port: base + 10 })]
}

test('moves a player to another shard with their state and the client follows', async (): Promise<void> => {
  const moves: PlayerMove[] = []
  const note = (move: unknown): void => {
    moves.push(move as PlayerMove)
  }

  subscribe('netifyjs:move', note)
  const [first, second, map] = await shards()
  const seen: string[] = []
  const notes = new Notes()

  for (const link of [first, second]) {
    const protocol = game('server').sharded({ link, shards: map })
    const dispatcher = PacketDispatcher.of<Player>().add<Door>(
      new Door(link.id, seen),
    )
    const server = await new ServerBootstrap()
      .childOptions({ logger: notes })
      .childHandler((channel: Channel): void => {
        channel.pipeline
          .addLast<ChannelHandler>('game', protocol.codec())
          .addLast<PacketDispatcher<Player>>('doors', dispatcher)
      })
      .bind({ hostname: '127.0.0.1', port: map.portOf(link.id) })
    servers.push(server)
  }

  const protocol = game('client').sharded()
  const traveller = new Traveller()
  const dispatcher = PacketDispatcher.of().add<Traveller>(traveller)
  const client = new ReconnectingClient(
    new Bootstrap()
      .options({ logger: notes })
      .handler((channel: Channel): void => {
        channel.pipeline
          .addLast<ChannelHandler>('game', protocol.codec())
          .addLast<PacketDispatcher>('traveller', dispatcher)
      }),
    { hostname: '127.0.0.1', port: map.portOf(0) },
  )
  clients.push(client)

  await client.start()
  await traveller.answered.promise

  expect<string[]>(traveller.seen).toEqual(['opened', 'moved', '1 ben: hi'])
  expect<string[]>(seen.toSorted()).toEqual(['0 closed true', '1 moved ben 7'])
  expect<string[]>(notes.warnings).toEqual([])
  expect<number>(first.stats.handoffs).toBe(1)

  unsubscribe('netifyjs:move', note)
  expect(
    moves.map(
      ({ direction, shard }): string => `${direction} ${String(shard)}`,
    ),
  ).toEqual(['out 1', 'in 0'])
  expect(moves[0]?.token).toBe(moves[1]?.token)
})

test('sends a player back for a failed claim and hangs up once nobody has them', async (): Promise<void> => {
  const [first, second, map] = await shards()
  const client = game('client').sharded()
  const arrive = client.encode(Arrive.of({ token: '0.gone' }))

  const landing = EmbeddedChannel.of(
    game('server').sharded({ link: second, shards: map }).codec(),
    PacketDispatcher.of(),
  )
  landing.writeInbound(arrive)
  while (landing.isActive) await landing.settle()

  const back = new TextDecoder().decode(
    landing.readOutbound() ?? new Uint8Array(),
  )
  expect<unknown>(JSON.parse(back)).toEqual({
    type: '_move',
    host: '',
    port: map.portOf(0),
    token: '0.gone',
  })

  const home = EmbeddedChannel.of(
    game('server').sharded({ link: first, shards: map }).codec(),
    PacketDispatcher.of(),
  )
  home.writeInbound(arrive)
  await Bun.sleep(10)

  expect<() => void>((): void => {
    home.checkException()
  }).toThrow('Player is lost')
  expect<boolean>(home.isActive).toBe(false)

  expect<() => void>((): void => {
    game('server').sharded()
  }).toThrow('Shards are missing')
  expect<() => void>((): void => {
    game('client').sharded().sharded()
  }).toThrow('Protocol is already sharded')
})

test('rate limits failed arrivals per address and refuses repeated moves', async (): Promise<void> => {
  const [first, second, map] = await shards()
  const protocol = game('server').sharded({ link: second, shards: map })
  const client = game('client').sharded()
  const arrive = client.encode(Arrive.of({ token: '0.gone' }))

  for (let attempt = 0; attempt < 21; attempt++) {
    const channel = EmbeddedChannel.of(protocol.codec(), PacketDispatcher.of())
    channel.writeInbound(arrive)
    while (channel.isActive) await channel.settle()
  }

  const flooded = EmbeddedChannel.of(protocol.codec(), PacketDispatcher.of())

  expect<() => void>((): void => {
    flooded.writeInbound(arrive)
  }).toThrow('Too many arrival attempts')
  expect<boolean>(flooded.isActive).toBe(false)

  const home = game('server').sharded({ link: first, shards: map })
  const seen: string[] = []
  const dispatcher = PacketDispatcher.of<Player>().add<Door>(
    new Door(first.id, seen),
  )
  const moving = EmbeddedChannel.of(home.codec(), dispatcher)
  moving.writeInbound(
    client.encode(Login.of({ name: 'ben' })),
    client.encode(Travel.of({ shard: 1 })),
    client.encode(Chat.of({ room: 0, text: 'late' })),
  )
  await moving.settle()

  expect<string[]>(seen).toEqual(['0 closed true'])

  const fresh = game('server').sharded({ link: second, shards: map })
  const bogus = EmbeddedChannel.of(fresh.codec(), PacketDispatcher.of())
  bogus.writeInbound(client.encode(Arrive.of({ token: '00.bad' })))
  await Bun.sleep(10)

  expect<() => void>((): void => {
    bogus.checkException()
  }).toThrow('Player is lost')
  expect<boolean>(bogus.isActive).toBe(false)

  const makePeer = (hostname: string): ReliablePeer =>
    ({
      address: { hostname, port: 5000 },
      close: (): void => undefined,
      send: (): void => undefined,
    }) as unknown as ReliablePeer
  const link = { deliver: (): void => undefined }

  for (let attempt = 0; attempt < 21; attempt++) {
    const channel = EmbeddedChannel.of(PacketDispatcher.of())
    const peerSession = Session.peer(
      channel,
      makePeer('10.0.0.1'),
      link,
      null,
      fresh.handoff,
    )
    channel.writeInbound(
      Arrival.of(peerSession, Arrive.of({ token: '0.gone' })),
    )
  }

  await Bun.sleep(20)

  const blockedChannel = EmbeddedChannel.of(PacketDispatcher.of())
  const blockedPeer = Session.peer(
    blockedChannel,
    makePeer('10.0.0.1'),
    link,
    null,
    fresh.handoff,
  )
  expect<() => void>((): void => {
    blockedChannel.writeInbound(
      Arrival.of(blockedPeer, Arrive.of({ token: '0.gone' })),
    )
  }).toThrow('Too many arrival attempts')

  const otherChannel = EmbeddedChannel.of(PacketDispatcher.of())
  const otherPeer = Session.peer(
    otherChannel,
    makePeer('10.0.0.2'),
    link,
    null,
    fresh.handoff,
  )
  expect<() => void>((): void => {
    otherChannel.writeInbound(
      Arrival.of(otherPeer, Arrive.of({ token: '0.gone' })),
    )
  }).not.toThrow()
  await Bun.sleep(10)

  const sharedCalls: string[] = []
  const asyncStore = {
    take: (key: string): Promise<boolean> => {
      sharedCalls.push(key)
      return Promise.resolve(sharedCalls.length === 1)
    },
  }
  const sharedProtocol = game('server').sharded({
    link: second,
    shards: map,
    store: asyncStore,
  })
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = EmbeddedChannel.of(
      sharedProtocol.codec(),
      PacketDispatcher.of(),
    )
    failed.writeInbound(arrive)
    while (failed.isActive) await failed.settle()
  }

  const denied = EmbeddedChannel.of(
    sharedProtocol.codec(),
    PacketDispatcher.of(),
  )
  expect<() => void>((): void => {
    denied.writeInbound(arrive)
  }).toThrow('Too many arrival attempts')
  expect<boolean>(denied.isActive).toBe(false)
  expect<number>(sharedCalls.length).toBe(2)
})

test('lets a crowd behind one address move at once', async (): Promise<void> => {
  const [first, second, map] = await shards()
  const seen: string[] = []
  const store = {
    take: (): boolean => {
      seen.push('counted')
      return false
    },
  }
  const protocol = game('server').sharded({ link: second, shards: map, store })
  const client = game('client').sharded()
  const dispatcher = PacketDispatcher.of<Player>().add<Door>(
    new Door(second.id, seen),
  )

  const channels: EmbeddedChannel[] = []
  for (let index = 0; index < 60; index++) {
    const token = first.handoffs.start(second.id, { name: 'ben', health: 7 })
    const channel = EmbeddedChannel.of(protocol.codec(), dispatcher)
    channel.writeInbound(client.encode(Arrive.of({ token })))
    channels.push(channel)
  }

  for (let wait = 0; wait < 100 && seen.length < 60; wait++) {
    await Bun.sleep(10)
  }

  expect<string[]>(seen).toEqual(new Array<string>(60).fill('1 moved ben 7'))
  expect<boolean>(
    channels.every((channel: EmbeddedChannel): boolean => channel.isActive),
  ).toBe(true)
})

test('emits Closed once on disconnect during in-flight shard handoff', async (): Promise<void> => {
  const [first, second, map] = await shards()
  const client = game('client').sharded()

  const firstClosed: (string | null)[] = []
  /**
   * Records every Closed event and the user attached to it
   * @class
   */
  class CloseWatcher {
    /**
     * Notes the user on disconnect
     * @param session disconnected session
     */
    @when<Closed>(Closed)
    public closed(session: Session<Player>): void {
      firstClosed.push(session.user?.name ?? null)
    }
  }

  const landingDeferred = Promise.withResolvers<{
    readonly arrived: boolean
    readonly state: unknown
    readonly move: null
    readonly cause: null
  }>()
  const arrivedProtocol = game('server').sharded({ link: second, shards: map })
  const handoff = arrivedProtocol.handoff
  if (handoff === null) throw new Error('Handoff is missing')

  handoff.land = (): Promise<never> =>
    landingDeferred.promise as unknown as Promise<never>
  const arrivedChannel = EmbeddedChannel.of(
    arrivedProtocol.codec(),
    PacketDispatcher.of<Player>().add<CloseWatcher>(new CloseWatcher()),
  )
  arrivedChannel.writeInbound(client.encode(Arrive.of({ token: '0.live' })))
  await arrivedChannel.close()
  expect<readonly (string | null)[]>(firstClosed).toEqual([])

  landingDeferred.resolve({
    arrived: true,
    state: { name: 'ben', health: 9 },
    move: null,
    cause: null,
  })
  await arrivedChannel.settle()
  expect<readonly (string | null)[]>(firstClosed).toEqual(['ben'])

  const failedClosed: (string | null)[] = []
  /**
   * Records Closed events on a failed arrival
   * @class
   */
  class FailedWatcher {
    /**
     * Notes the user on disconnect
     * @param session disconnected session
     */
    @when<Closed>(Closed)
    public closed(session: Session<Player>): void {
      failedClosed.push(session.user?.name ?? null)
    }
  }

  const failDeferred = Promise.withResolvers<boolean>()
  const failedProtocol = game('server').sharded({
    link: first,
    shards: map,
    store: {
      take: (): Promise<boolean> => failDeferred.promise,
    },
  })
  const failedChannel = EmbeddedChannel.of(
    failedProtocol.codec(),
    PacketDispatcher.of<Player>().add<FailedWatcher>(new FailedWatcher()),
  )
  failedChannel.writeInbound(client.encode(Arrive.of({ token: '0.fail' })))
  await failedChannel.close()
  expect<readonly (string | null)[]>(failedClosed).toEqual([])

  failDeferred.resolve(false)
  await failedChannel.settle()
  expect<readonly (string | null)[]>(failedClosed).toEqual([null])
})

test('validates Move role, port, host and same-host redirect policy on clients', async (): Promise<void> => {
  const [first, second, map] = await shards()
  const serverProtocol = game('server').sharded({ link: first, shards: map })
  const serverChannel = EmbeddedChannel.of(
    serverProtocol.codec(),
    PacketDispatcher.of(),
  )
  const serverSession = Session.of(serverChannel)

  expect<() => void>((): void => {
    serverChannel.writeInbound(
      Move.of({ host: '127.0.0.1', port: map.portOf(1), token: '0.a' }),
    )
  }).toThrow('Move is unexpected')
  expect<boolean>(serverSession.moving).toBe(false)
  expect<boolean>(serverChannel.isActive).toBe(false)

  const unsharded = EmbeddedChannel.of(
    game('client').codec(),
    PacketDispatcher.of(),
  )
  expect<() => void>((): void => {
    unsharded.writeInbound(
      Move.of({ host: '127.0.0.1', port: map.portOf(1), token: '0.a' }),
    )
  }).toThrow('Move is unexpected')
  expect<boolean>(Session.of(unsharded).moving).toBe(false)

  const clientProtocol = game('client').sharded()
  const clientChannel = EmbeddedChannel.of(
    clientProtocol.codec(),
    PacketDispatcher.of(),
  )
  expect<() => void>((): void => {
    clientChannel.writeInbound(
      serverProtocol.encode(Move.of({ host: '', port: 0, token: '0.a' })),
    )
  }).toThrow('Move port is invalid')
  expect<boolean>(Session.of(clientChannel).moving).toBe(false)

  for (const badHost of [
    'evil.com/path',
    'user@127.0.0.1',
    'host name',
    '127.0.0.1\n',
    'host?a=1',
    'host#frag',
    'bad_host!',
    '127.0.0.1:9000',
    '..',
  ]) {
    const channel = EmbeddedChannel.of(
      clientProtocol.codec(),
      PacketDispatcher.of(),
    )
    expect<() => void>((): void => {
      channel.writeInbound(
        serverProtocol.encode(
          Move.of({ host: badHost, port: map.portOf(1), token: '0.a' }),
        ),
      )
    }).toThrow('Move host is invalid')
    expect<boolean>(Session.of(channel).moving).toBe(false)
  }

  const crossHostErrors: string[] = []
  const crossServer = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      const protocol = game('server').sharded({
        link: first,
        shards: map,
        host: '127.0.0.2',
      })
      channel.pipeline
        .addLast<ChannelHandler>('game', protocol.codec())
        .addLast<PacketDispatcher<Player>>(
          'doors',
          PacketDispatcher.of<Player>().add<Door>(new Door(first.id, [])),
        )
    })
    .bind({ hostname: '127.0.0.1', port: map.portOf(0) })
  servers.push(crossServer)

  const refusedDone = Promise.withResolvers<undefined>()
  const blockedClient = new ReconnectingClient(
    new Bootstrap().handler((channel: Channel): void => {
      channel.pipeline
        .addLast<ChannelHandler>('game', game('client').sharded().codec())
        .addLast<PacketDispatcher>(
          'traveller',
          PacketDispatcher.of().add<Traveller>(new Traveller()),
        )
        .addLast<ChannelHandler>('catch', {
          /**
           * Records the refused cross-host redirect error
           * @param _context pipeline context
           * @param error caught failure
           */
          exceptionCaught: (_context, error: unknown): void => {
            crossHostErrors.push(error instanceof Error ? error.message : '')
            refusedDone.resolve(undefined)
          },
        })
    }),
    { hostname: '127.0.0.1', port: map.portOf(0) },
  )
  clients.push(blockedClient)

  await blockedClient.start()
  await refusedDone.promise
  expect<string[]>(crossHostErrors).toContain('Move host is refused')
  await blockedClient.stop()

  const secondSeen: string[] = []
  const secondServer = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      const protocol = game('server').sharded({ link: second, shards: map })
      channel.pipeline
        .addLast<ChannelHandler>('game', protocol.codec())
        .addLast<PacketDispatcher<Player>>(
          'doors',
          PacketDispatcher.of<Player>().add<Door>(
            new Door(second.id, secondSeen),
          ),
        )
    })
    .bind({ hostname: '127.0.0.2', port: map.portOf(1) })
  servers.push(secondServer)

  const crossTraveller = new Traveller()
  const allowedClient = new ReconnectingClient(
    new Bootstrap().handler((channel: Channel): void => {
      channel.pipeline
        .addLast<ChannelHandler>(
          'game',
          game('client')
            .sharded({
              /**
               * Explicitly opts into cross-host redirects
               */
              allowCrossHostMove: true,
            })
            .codec(),
        )
        .addLast<PacketDispatcher>(
          'traveller',
          PacketDispatcher.of().add<Traveller>(crossTraveller),
        )
    }),
    { hostname: '127.0.0.1', port: map.portOf(0) },
  )
  clients.push(allowedClient)

  await allowedClient.start()
  await crossTraveller.answered.promise
  expect<string[]>(crossTraveller.seen).toEqual([
    'opened',
    'moved',
    '1 ben: hi',
  ])
  expect<string[]>(secondSeen).toEqual(['1 moved ben 7'])

  const [v6First, v6Second, v6Map] = await shards()
  const v6Seen: string[] = []
  const v6ServerOne = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      const protocol = game('server').sharded({
        link: v6First,
        shards: v6Map,
        host: '[::1]',
      })
      channel.pipeline
        .addLast<ChannelHandler>('game', protocol.codec())
        .addLast<PacketDispatcher<Player>>(
          'doors',
          PacketDispatcher.of<Player>().add<Door>(new Door(v6First.id, v6Seen)),
        )
    })
    .bind({ hostname: '::1', port: v6Map.portOf(0) })
  servers.push(v6ServerOne)

  const v6ServerTwo = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      const protocol = game('server').sharded({ link: v6Second, shards: v6Map })
      channel.pipeline
        .addLast<ChannelHandler>('game', protocol.codec())
        .addLast<PacketDispatcher<Player>>(
          'doors',
          PacketDispatcher.of<Player>().add<Door>(
            new Door(v6Second.id, v6Seen),
          ),
        )
    })
    .bind({ hostname: '::1', port: v6Map.portOf(1) })
  servers.push(v6ServerTwo)

  const v6Traveller = new Traveller()
  const v6Client = new ReconnectingClient(
    new Bootstrap().handler((channel: Channel): void => {
      channel.pipeline
        .addLast<ChannelHandler>('game', game('client').sharded().codec())
        .addLast<PacketDispatcher>(
          'traveller',
          PacketDispatcher.of().add<Traveller>(v6Traveller),
        )
    }),
    { hostname: '::1', port: v6Map.portOf(0) },
  )
  clients.push(v6Client)

  await v6Client.start()
  await v6Traveller.answered.promise
  expect<string[]>(v6Traveller.seen).toEqual(['opened', 'moved', '1 ben: hi'])
})

test('counts no failures for players without an address', async () => {
  const strikes = new ArrivalStrikes(new MemoryLimitStore())
  for (let count = 0; count < 30; count++) {
    await strikes.add('')
    await strikes.add('10.0.0.1')
  }

  expect(strikes.isBlocked('')).toBe(false)
  expect(strikes.isBlocked('10.0.0.1')).toBe(true)
})
