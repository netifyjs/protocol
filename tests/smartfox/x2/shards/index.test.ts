import { afterAll, describe, expect, test } from 'bun:test'

import { ByteBuf, Cluster, ShardMap } from '@netifyjs/netify'
import * as SFS2X from 'sfs2x-api'

import {
  BlueBox,
  ClusterJoinOrCreateRequest,
  CreateRoomRequest,
  CreateRoomResponse,
  ExtensionRequest,
  ExtensionResponse,
  GameServerConnectionRequired,
  GenericMessageRequest,
  GenericMessageResponse,
  HandshakeResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  LoginRequest,
  LoginResponse,
  LogoutRequest,
  LogoutResponse,
  MessageRecipientMode,
  PacketCipher,
  ReconnectionFailureEvent,
  RoomSettingsFormat,
  SfsObject,
  SmartFox2X,
  SmartFox2XCodec,
  WebHandler,
} from '../../../../src/smartfox/x2/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'
import {
  OfficialClient,
  type OfficialEvent,
} from '../../../fixtures/official/index.ts'
import { Poller } from '../../../fixtures/poller/index.ts'
import { Postbox } from '../../../fixtures/postbox/index.ts'
import { Visitor } from '../../../fixtures/visitor/index.ts'

const script = `${import.meta.dir}/../../../fixtures/realm/index.ts`
const port = Harbour.row(3)
const web = Harbour.row(3)
const udp = Harbour.free()
const shards = new ShardMap({
  /**
   * One per worker
   */
  count: 3,
  /**
   * Shard 0 listens here
   */
  port,
})

const cluster = new Cluster({
  /**
   * The 2X server
   */
  script,
  /**
   * Each on its own port
   */
  workers: 3,
  /**
   * A port per shard, a gateway for broadcasts and datagrams on shard 0
   */
  env: {
    PORT: String(port),
    WEB: String(web),
    UDP: String(udp),
    LAYOUT: 'ports',
    GATEWAY: '1',
    HOLD: '2000',
  },
}).start()
await cluster.whenReady()

const peers = [Harbour.free(), Harbour.free(), Harbour.free()]
const far = Harbour.row(3)
const pages = Harbour.row(3)

/**
 * Starts one shard by hand, the way separate machines would
 * @param shard its place among the peers
 */
const boot = (shard: number): Bun.Subprocess =>
  Bun.spawn({
    /**
     * The same server, with no cluster above it
     */
    cmd: [process.execPath, script],
    /**
     * Its place among the peers and the secret they share
     */
    env: {
      ...Bun.env,
      PORT: String(far),
      WEB: String(pages),
      LAYOUT: 'ports',
      PEERS: JSON.stringify(peers),
      SHARD: String(shard),
      SECRET: 'between machines',
    },
    /**
     * Server logs go where the test's do
     */
    stdio: ['ignore', 'inherit', 'inherit'],
  })

const machines = peers.map((_: number, shard: number): Bun.Subprocess =>
  boot(shard),
)

/**
 * Connects to one shard as soon as it listens
 * @param at the shard's port
 */
const reach = async (at: number): Promise<Visitor> => {
  for (;;) {
    const visitor = await Visitor.connect(at).catch((): null => null)
    if (visitor !== null) return visitor

    await Bun.sleep(25)
  }
}

/**
 * Asks where a logged in session runs
 * @param visitor who's asking
 */
const where = async (visitor: Visitor): Promise<number[]> => {
  visitor.send(ExtensionRequest.of('where', SfsObject.of()))
  const { params } = await visitor.next<ExtensionResponse>(ExtensionResponse)

  return [params.getInt('shard') ?? -1, params.getInt('front') ?? -1]
}

/**
 * Joins the lobby and gives its id
 * @param visitor who's joining
 */
const join = async (visitor: Visitor): Promise<number> => {
  visitor.send(JoinRoomRequest.of(null, 'Lobby'))
  const joined = await visitor.next<JoinRoomResponse>(JoinRoomResponse)

  return joined.room?.id ?? -1
}

/**
 * The next few public messages a visitor hears
 * @param visitor who's listening
 * @param count how many
 */
const hear = async (visitor: Visitor, count: number): Promise<string[]> => {
  const heard: string[] = []
  while (heard.length < count) {
    const packet = await visitor.next<GenericMessageResponse>(
      GenericMessageResponse,
    )
    heard.push(packet.message)
  }

  return heard
}

/**
 * Several packets as the bytes of one write
 * @param packets what a client sends
 */
const pack = (packets: readonly object[]): ByteBuf => {
  const client = SmartFox2X.client()

  return ByteBuf.wrap(
    Buffer.concat(
      packets.map((packet: object): Uint8Array => {
        const bytes = client.encode(packet)
        if (bytes === null) throw new Error('Packet is unknown')

        return bytes
      }),
    ),
  )
}

/**
 * How many broadcasts a visitor's shard published once for every shard
 * @param visitor who's asking
 */
const published = async (visitor: Visitor): Promise<number> => {
  visitor.send(ExtensionRequest.of('stats', SfsObject.of()))
  const { params } = await visitor.next<ExtensionResponse>(ExtensionResponse)

  return params.getInt('published') ?? -1
}

/**
 * A request for a notice from the server to the zone or to a room group
 * @param text what it says
 * @param group the group it's for, null for the zone
 */
const shout = (text: string, group: string | null = null): ExtensionRequest => {
  const params = SfsObject.of().putUtfString('text', text)

  return ExtensionRequest.of(
    'shout',
    group === null ? params : params.putUtfString('group', group),
  )
}

/**
 * Messages and new rooms a visitor hears, up to a message with a given text
 * @param visitor who's listening
 * @param last text of the message to stop at
 */
const collect = async (visitor: Visitor, last: string): Promise<string[]> => {
  const heard: string[] = []
  while (heard.at(-1) !== last) {
    for (const packet of await visitor.until<GenericMessageResponse>(
      GenericMessageResponse,
    )) {
      if (packet instanceof GenericMessageResponse) heard.push(packet.message)
      if (packet instanceof CreateRoomResponse) {
        heard.push(packet.room?.name ?? '')
      }
    }
  }

  return heard
}

afterAll(async (): Promise<void> => {
  for (const machine of machines) machine.kill('SIGTERM')

  await Promise.all([
    cluster.stop(),
    ...machines.map(
      (machine: Bun.Subprocess): Promise<number> => machine.exited,
    ),
  ])
})

describe('SmartFoxServer 2X with a port per shard', (): void => {
  const owner = shards.shardOf('game')
  const home = shards.shardOf('lobby')
  const lines = ['m0', 'm1', 'm2', 'm3', 'm4', 'end']

  test('gives a room of plain, encrypted, WebSocket and BlueBox players on other shards each message once and in order', async (): Promise<void> => {
    const plain = await Visitor.named(shards.portOf(0), 'plain')
    const secret = await Visitor.connect(shards.portOf(2))
    const response = await fetch(
      `http://127.0.0.1:${String(web)}${WebHandler.cryptoPath}`,
      {
        /**
         * Forms are posted
         */
        method: 'POST',
        /**
         * The session the key is for
         */
        body: new URLSearchParams({ [WebHandler.tokenField]: secret.token }),
      },
    )
    if (secret.channel === null) throw new Error('Channel is missing')

    SmartFox2XCodec.secure(
      secret.channel,
      PacketCipher.parse(await response.text()),
    )
    await secret.login('secret')
    expect<number[][]>([await where(plain), await where(secret)]).toEqual([
      [owner, 0],
      [owner, 2],
    ])

    const official = await OfficialClient.named(web, 'official')
    const poller = await Poller.connect(web + 2, web)
    await poller.send(web + 1, LoginRequest.of('game', 'poller'))
    await poller.next<LoginResponse>(web, LoginResponse)
    await poller.send(web + 2, JoinRoomRequest.of(null, 'Lobby'))
    await poller.next<JoinRoomResponse>(web + 1, JoinRoomResponse)

    const room = await join(plain)
    await join(secret)
    await official.ask(
      new SFS2X.JoinRoomRequest('Lobby'),
      SFS2X.SFSEvent.ROOM_JOIN,
    )

    const client = SmartFox2X.client()
    const burst = lines.map((line: string): Uint8Array => {
      const bytes = client.encode(
        GenericMessageRequest.publicMessage(line, room, plain.id),
      )
      if (bytes === null) throw new Error('Packet is unknown')

      return bytes
    })
    plain.channel?.writeAndFlushSync(ByteBuf.wrap(Buffer.concat(burst)))

    const tunnelled: string[] = []
    const spoken: string[] = []
    while (tunnelled.length < lines.length) {
      const packet = await poller.next<GenericMessageResponse>(
        web,
        GenericMessageResponse,
      )
      const event: OfficialEvent = await official.next(
        SFS2X.SFSEvent.PUBLIC_MESSAGE,
      )
      tunnelled.push(packet.message)
      spoken.push(event.message ?? '')
    }

    expect<string[][]>([
      await hear(plain, lines.length),
      await hear(secret, lines.length),
      spoken,
      tunnelled,
    ]).toEqual([lines, lines, lines, lines])

    const reporter = await Visitor.named(shards.portOf(1), 'reporter', 'z3')
    plain.send(ExtensionRequest.of('tune', SfsObject.of()))
    await plain.next<ExtensionResponse>(ExtensionResponse)

    let news: ExtensionResponse | null = null
    while (news === null) {
      reporter.send(ExtensionRequest.of('news', SfsObject.of().putInt('n', 9)))
      news = await Promise.race([
        plain.next<ExtensionResponse>(ExtensionResponse),
        Bun.sleep(50).then((): null => null),
      ])
    }

    expect<unknown[]>([news.command, news.params.getInt('n')]).toEqual([
      'news',
      9,
    ])

    official.sfs.disconnect()
    await poller.quit(web + 1)
    await Promise.all([plain.quit(), secret.quit(), reporter.quit()])
  })

  test('carries datagrams for a player whose zone and connection are on other shards', async (): Promise<void> => {
    const visitor = await Visitor.named(shards.portOf(2), 'ursula')
    const postbox = await Postbox.open()
    const client = SmartFox2X.client()

    postbox.send(
      client.frame(
        client.serializer.encode(
          SfsObject.of()
            .putByte('c', 1)
            .putByte('h', 1)
            .putLong('i', 0n)
            .putInt('u', visitor.id),
        ),
      ),
      udp,
    )
    const greeting = await postbox.next()
    const payload = client.payload(
      ExtensionRequest.of('echo', SfsObject.of().putInt('n', 7)),
      1n,
      visitor.id,
    )
    if (payload === null) throw new Error('Packet is unknown')

    postbox.send(client.frame(payload, null, true), udp)
    const echoed = Visitor.open(await postbox.next())
    expect<unknown[]>([
      owner === 0,
      client.unwrap(greeting[0] ?? 0, greeting.subarray(3)).has('h'),
      echoed instanceof ExtensionResponse ? echoed.params.getInt('n') : null,
    ]).toEqual([false, true, 7])

    await postbox.stop()
    await visitor.quit()
  })

  test('sends a lobby player to the shard their game lives on with a token', async (): Promise<void> => {
    const visitor = await Visitor.named(
      shards.portOf(shards.shardOf('lobby')),
      'traveller',
      'lobby',
    )
    visitor.send(ClusterJoinOrCreateRequest.of())
    const node = await visitor.next<GameServerConnectionRequired>(
      GameServerConnectionRequired,
    )
    expect<unknown[]>([node.port, node.zone]).toEqual([
      shards.portOf(owner),
      'game',
    ])

    const cheat = await Visitor.connect(node.port)
    cheat.send(
      LoginRequest.hashed(node.zone, 'traveller', 'a guess', cheat.token),
    )
    const refused = await cheat.next<LoginResponse>(LoginResponse)

    const arrived = await Visitor.connect(node.port)
    arrived.send(
      LoginRequest.hashed(node.zone, 'traveller', node.token, arrived.token),
    )
    const login = await arrived.next<LoginResponse>(LoginResponse)
    expect<unknown[]>([
      refused.error === null,
      login.error,
      login.name,
      login.params?.getInt('from'),
      await where(arrived),
    ]).toEqual([false, null, 'traveller', home, [owner, owner]])

    visitor.send(LogoutRequest.of())
    await visitor.next<LogoutResponse>(LogoutResponse)
    visitor.send(
      LoginRequest.hashed('lobby', 'traveller', node.token, visitor.token),
    )
    const twice = await visitor.next<LoginResponse>(LoginResponse)
    expect<boolean>(twice.error === null).toBe(false)

    await Promise.all([visitor.quit(), cheat.quit(), arrived.quit()])
  })

  test('takes a player back with the same token if they never reached their game, and only there', async (): Promise<void> => {
    const visitor = await Visitor.named(
      shards.portOf(home),
      'wanderer',
      'lobby',
    )
    visitor.send(ClusterJoinOrCreateRequest.of())
    const node = await visitor.next<GameServerConnectionRequired>(
      GameServerConnectionRequired,
    )

    visitor.send(LogoutRequest.of())
    await visitor.next<LogoutResponse>(LogoutResponse)
    visitor.send(
      LoginRequest.hashed('lobby', 'wanderer', node.token, visitor.token),
    )
    const back = await visitor.next<LoginResponse>(LoginResponse)

    const late = await Visitor.connect(node.port)
    late.send(
      LoginRequest.hashed(node.zone, 'wanderer', node.token, late.token),
    )
    const refused = await late.next<LoginResponse>(LoginResponse)
    expect<unknown[]>([
      back.error,
      back.params?.getInt('from'),
      await where(visitor),
      refused.error === null,
    ]).toEqual([null, home, [home, home], false])

    await Promise.all([visitor.quit(), late.quit()])
  })

  test('sends zone, group and room list broadcasts through the gateway in order with private messages', async (): Promise<void> => {
    const moderator = await Visitor.connect(shards.portOf(0))
    moderator.send(
      LoginRequest.hashed('game', 'moderator', 'secret', moderator.token),
    )
    await moderator.next<LoginResponse>(LoginResponse)
    const near = await Visitor.named(shards.portOf(owner), 'near')
    const distant = await Visitor.named(shards.portOf(2), 'distant')
    for (const visitor of [moderator, near, distant]) await join(visitor)

    let rooms = 0
    const warm: (() => object)[] = [
      (): object => shout('warm'),
      (): object => shout('warm', 'default'),
      (): object =>
        CreateRoomRequest.of(
          RoomSettingsFormat.defaults(`warm${String(rooms++)}`),
        ),
    ]
    for (const packet of warm) {
      const before = await published(moderator)
      let after = before
      while (after === before) {
        moderator.send(packet())
        after = await published(moderator)
      }
    }

    moderator.send(shout('go'))
    for (const visitor of [near, distant]) await collect(visitor, 'go')

    const before = await published(moderator)
    moderator.channel?.writeAndFlushSync(
      pack([
        shout('zone'),
        GenericMessageRequest.privateMessage('first', near.id),
        GenericMessageRequest.privateMessage('first', distant.id),
        shout('group', 'default'),
        CreateRoomRequest.of(RoomSettingsFormat.defaults('Den')),
        GenericMessageRequest.moderatorMessage(
          'moderator',
          MessageRecipientMode.TO_ZONE,
        ),
        GenericMessageRequest.moderatorMessage(
          'moderators',
          MessageRecipientMode.TO_GROUP,
          'default',
        ),
        GenericMessageRequest.privateMessage('second', near.id),
        GenericMessageRequest.privateMessage('second', distant.id),
        shout('end'),
      ]),
    )
    const order = [
      'zone',
      'first',
      'group',
      'Den',
      'moderator',
      'moderators',
      'second',
      'end',
    ]
    expect<unknown[]>([
      await collect(near, 'end'),
      await collect(distant, 'end'),
      (await published(moderator)) - before >= 4,
    ]).toEqual([order, order, true])

    await Promise.all([moderator.quit(), near.quit(), distant.quit()])
  })

  test('logs a player out of one zone and into a zone on another shard on the same connection', async (): Promise<void> => {
    const visitor = await Visitor.named(shards.portOf(0), 'nomad')
    const first = await where(visitor)

    visitor.send(LogoutRequest.of())
    await visitor.next<LogoutResponse>(LogoutResponse)
    await visitor.login('nomad', 'z3')
    const second = await where(visitor)

    const twin = await Visitor.named(shards.portOf(0), 'nomad')
    const other = await Visitor.named(shards.portOf(0), 'other', 'z3')
    const room = await join(visitor)
    await join(other)
    other.send(GenericMessageRequest.publicMessage('new zone', room, 0))
    expect<unknown[]>([
      first,
      second[0],
      twin.id > 0,
      await hear(visitor, 1),
    ]).toEqual([[owner, 0], shards.shardOf('z3'), true, ['new zone']])

    await Promise.all([visitor.quit(), twin.quit(), other.quit()])
  })

  test('gives a lost player their session back through another shard, even after their own shard died', async (): Promise<void> => {
    const carol = await Visitor.named(shards.portOf(0), 'carol')
    const dave = await Visitor.named(shards.portOf(0), 'dave')
    const erin = await Visitor.connect(shards.portOf(2))
    erin.send(ExtensionRequest.of('front', SfsObject.of()))
    const front = await erin.next<ExtensionResponse>(ExtensionResponse)
    await erin.login('erin')
    const poller = await Poller.connect(web + 2, web)

    const room = await join(carol)
    await join(dave)
    await join(erin)
    await where(carol)
    await carol.quit()

    const back = await Visitor.connect(shards.portOf(2), carol.token)
    const resumed = await back.next<HandshakeResponse>(HandshakeResponse)

    const polling = Poller.post(web, `${poller.id}|poll|null`)
    await Bun.sleep(100)
    const killed = performance.now()
    process.kill(front.params.getInt('pid') ?? -1, 'SIGKILL')
    await Promise.all([erin.gone, back.gone])
    expect<unknown[]>([
      await polling,
      performance.now() - killed < 1000,
      await Poller.post(web, `${poller.id}|data|AAAA`),
    ]).toEqual([BlueBox.lost, true, BlueBox.lost])

    const again = await Visitor.connect(shards.portOf(0), resumed.token)
    const returned = await Visitor.connect(shards.portOf(0), erin.token)
    await again.next<HandshakeResponse>(HandshakeResponse)
    await returned.next<HandshakeResponse>(HandshakeResponse)

    dave.send(GenericMessageRequest.publicMessage('still there?', room, 0))
    expect<string[][]>([await hear(again, 1), await hear(returned, 1)]).toEqual(
      [['still there?'], ['still there?']],
    )

    const stranger = await Visitor.connect(shards.portOf(0), 'no such token')
    await stranger.next<ReconnectionFailureEvent>(ReconnectionFailureEvent)
    await stranger.gone

    const revived = await reach(shards.portOf(2))
    await revived.login('revived')
    expect<unknown[]>([await where(revived), cluster.stats.restarts]).toEqual([
      [owner, 2],
      1,
    ])

    await Promise.all([
      dave.quit(),
      again.quit(),
      returned.quit(),
      revived.quit(),
    ])
  })

  test('lets players go and takes them again across a stop-first reload', async (): Promise<void> => {
    const before = await Visitor.named(shards.portOf(0), 'before')
    expect<number[]>(await where(before)).toEqual([owner, 0])

    const reloading = cluster.reload('stop-first')
    await before.gone
    await reloading

    const after = await reach(shards.portOf(2))
    await after.login('before')
    expect<number[]>(await where(after)).toEqual([owner, 2])

    await after.quit()
  })
})

describe('SmartFoxServer 2X on shards that only share TCP peers and a secret', (): void => {
  test('logs players in and lets them chat across processes', async (): Promise<void> => {
    const map = new ShardMap({
      /**
       * One per process
       */
      count: 3,
      /**
       * Shard 0 listens here
       */
      port: far,
    })
    const first = await reach(map.portOf(0))
    const second = await reach(map.portOf(2))
    await reach(map.portOf(1)).then((probe: Visitor): Promise<void> =>
      probe.quit(),
    )
    await first.login('first')
    await second.login('second')

    const room = await join(first)
    await join(second)
    second.send(GenericMessageRequest.publicMessage('over tcp', room, 0))
    expect<unknown[]>([
      await where(first),
      await where(second),
      await hear(first, 1),
      await hear(second, 1),
    ]).toEqual([
      [map.shardOf('game'), 0],
      [map.shardOf('game'), 2],
      ['over tcp'],
      ['over tcp'],
    ])

    await Promise.all([first.quit(), second.quit()])
  })

  test('turns a stale token away within the lookup timeout and takes a handed off player back while a shard is down', async (): Promise<void> => {
    const map = new ShardMap({
      /**
       * One per process
       */
      count: 3,
      /**
       * Shard 0 listens here
       */
      port: far,
    })
    const home = map.shardOf('lobby')
    const away = map.shardOf('game')

    const visitor = await Visitor.named(map.portOf(home), 'stranded', 'lobby')
    visitor.send(ClusterJoinOrCreateRequest.of())
    const node = await visitor.next<GameServerConnectionRequired>(
      GameServerConnectionRequired,
    )

    machines[away]?.kill('SIGKILL')
    await machines[away]?.exited

    const asked = performance.now()
    const stranger = await Visitor.connect(map.portOf(home), 'no such token')
    await stranger.next<ReconnectionFailureEvent>(ReconnectionFailureEvent)
    const waited = performance.now() - asked
    await stranger.gone

    visitor.send(LogoutRequest.of())
    await visitor.next<LogoutResponse>(LogoutResponse)
    visitor.send(
      LoginRequest.hashed('lobby', 'stranded', node.token, visitor.token),
    )
    const back = await visitor.next<LoginResponse>(LoginResponse)

    machines[away] = boot(away)
    const late = await reach(node.port)
    late.send(
      LoginRequest.hashed(node.zone, 'stranded', node.token, late.token),
    )
    const refused = await late.next<LoginResponse>(LoginResponse)
    expect<unknown[]>([
      home === away,
      waited > 900 && waited < 2000,
      back.error,
      back.params?.getInt('from'),
      refused.error === null,
    ]).toEqual([false, true, null, home, false])

    await Promise.all([visitor.quit(), late.quit()])
  })
})
