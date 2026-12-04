import { afterAll, describe, expect, test } from 'bun:test'

import { Cluster, ShardMap, WorkerGroup } from '@netifyjs/netify'

import {
  BlueBox,
  CreateRoomRequest,
  JoinAccepted,
  JoinRoomRequest,
  LoginAccepted,
  LoginRefused,
  LoginRequest,
  PrivateMessage,
  PrivateMessageRequest,
  PublicMessage,
  PublicMessageRequest,
  RandomKey,
  RandomKeyRequest,
  RawReply,
  RawRequest,
  RoomAdded,
  RoomList,
  RoomListRequest,
} from '../../../../src/smartfox/pro/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'
import { Player } from '../../../fixtures/player/index.ts'

const script = `${import.meta.dir}/../../../fixtures/province/index.ts`
const port = Harbour.row(3)
const web = Harbour.row(3)
const shared = Harbour.free()
const threaded = Harbour.free()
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

const clusters = [
  new Cluster({
    /**
     * The Pro server
     */
    script,
    /**
     * Each on its own port
     */
    workers: 3,
    /**
     * A port per shard and a gateway for broadcasts
     */
    env: {
      PORT: String(port),
      WEB: String(web),
      LAYOUT: 'ports',
      GATEWAY: '1',
    },
  }).start(),
  new Cluster({
    /**
     * The Pro server
     */
    script,
    /**
     * All on one port
     */
    workers: 3,
    /**
     * Shared ports
     */
    env: { PORT: String(shared), WEB: String(Harbour.free()) },
  }).start(),
]
await Promise.all(
  clusters.map((cluster: Cluster): Promise<void> => cluster.whenReady()),
)

const group = new WorkerGroup({
  /**
   * The Pro server
   */
  script,
  /**
   * One thread per shard
   */
  workers: 3,
  /**
   * Shared ports
   */
  env: { PORT: String(threaded), WEB: String(Harbour.free()) },
}).start()

/**
 * Asks which shard a player's zone runs on and where their client is
 * @param player who's asking
 */
const where = async (player: Player): Promise<string[]> => {
  player.send(RawRequest.of('probe', 'where', -1, []))

  return (await player.next<RawReply>(RawReply)).values.slice(1)
}

/**
 * How many broadcasts a player's shard published once for every shard
 * @param player who's asking
 */
const published = async (player: Player): Promise<number> => {
  player.send(RawRequest.of('probe', 'stats', -1, []))

  return Number((await player.next<RawReply>(RawReply)).values[1])
}

/**
 * Chat lines and new rooms a player hears, up to a public line with a given text
 * @param player who's listening
 * @param last text of the line to stop at
 */
const collect = async (player: Player, last: string): Promise<string[]> => {
  const heard: string[] = []
  while (heard.at(-1) !== last) {
    for (const packet of await player.until<PublicMessage>(PublicMessage)) {
      if (packet instanceof RoomAdded) heard.push(packet.room.name)
      if (packet instanceof PrivateMessage) heard.push(packet.text)
      if (packet instanceof PublicMessage) heard.push(packet.text)
    }
  }

  return heard
}

/**
 * A request for a new room with nothing special about it
 * @param from room the creator is in
 * @param name what the new room is called
 */
const create = (from: number, name: string): CreateRoomRequest =>
  CreateRoomRequest.of(from, {
    name,
    password: '',
    maxUsers: 4,
    maxSpectators: 0,
    game: false,
    exit: false,
    spectator: false,
    count: null,
    extension: null,
    variables: [],
  })

/**
 * Logs players into one zone from every worker and has one of them speak
 * @param at the port the workers share
 */
const across = async (at: number): Promise<unknown[]> => {
  const players: Player[] = []
  const fronts = new Set<string>()
  let room = -1

  for (let tries = 0; tries < 300 && fronts.size < 3; tries++) {
    const player = await Player.named(at, `player${String(tries)}`, 'z1').catch(
      (): null => null,
    )
    if (player === null) {
      await Bun.sleep(20)
      continue
    }

    const [shard = '', front = ''] = await where(player)
    if (shard !== '1' || fronts.has(front)) {
      await player.quit()
      continue
    }

    fronts.add(front)
    players.push(player)
    room = await join(player)
  }

  players[0]?.send(PublicMessageRequest.of(room, 'hello'))
  const heard: string[] = []
  for (const player of players) {
    heard.push((await player.next<PublicMessage>(PublicMessage)).text)
  }

  await Promise.all(
    players.map((player: Player): Promise<void> => player.quit()),
  )
  return [[...fronts].sort(), heard]
}

/**
 * Joins the lobby and gives its id
 * @param player who's joining
 */
const join = async (player: Player): Promise<number> => {
  player.send(RoomListRequest.of())
  const [lobby] = (await player.next<RoomList>(RoomList)).rooms
  const room = lobby?.id ?? -1

  player.send(JoinRoomRequest.of(-1, room, '', false, false, -1))
  await player.next<JoinAccepted>(JoinAccepted)

  return room
}

/**
 * Posts one BlueBox command and reads the answer
 * @param at web port to post to
 * @param value what BlueBox should do
 */
const post = async (at: number, value: string): Promise<string> => {
  const response = await fetch(
    `http://127.0.0.1:${String(at)}${BlueBox.path}`,
    {
      /**
       * Forms are posted
       */
      method: 'POST',
      /**
       * One form field
       */
      body: new URLSearchParams({ sfsHttp: value }),
    },
  )

  return response.text()
}

/**
 * The first polled answer that mentions something
 * @param at web port to poll
 * @param id the BlueBox session
 * @param wanted text to wait for
 */
const poll = async (
  at: number,
  id: string,
  wanted: string,
): Promise<string> => {
  for (;;) {
    const answer = await post(at, `${id}poll`)
    if (answer.includes(wanted)) return answer
    if (answer === BlueBox.lost) throw new Error('Session is gone')
  }
}

afterAll(async (): Promise<void> => {
  await Promise.all([
    ...clusters.map((cluster: Cluster): Promise<void> => cluster.stop()),
    group.stop(),
  ])
})

describe('SmartFoxServer Pro on a cluster', (): void => {
  const owner = shards.shardOf('game')

  test('logs socket and BlueBox players on other shards into one zone and lets them chat', async (): Promise<void> => {
    const ann = await Player.connect(shards.portOf(0))
    ann.send(RandomKeyRequest.of())
    const { key } = await ann.next<RandomKey>(RandomKey)
    const hash = new Bun.CryptoHasher('md5')
      .update(`${key}secret`)
      .digest('hex')

    ann.send(LoginRequest.of('z3', 'ann', 'a guess'))
    ann.send(LoginRequest.of('game', 'ann', hash))
    const refused = await ann.next<LoginRefused>(LoginRefused)
    const accepted = await ann.next<LoginAccepted>(LoginAccepted)

    const bob = await Player.named(shards.portOf(2), 'bob')
    expect<unknown[]>([
      shards.shardOf('z3') === owner,
      refused,
      accepted.name,
      (await where(ann))[0],
      (await where(bob)).slice(0, 2),
    ]).toEqual([
      false,
      LoginRefused.of('Password is wrong'),
      'ann',
      String(owner),
      [String(owner), '2'],
    ])

    const id = (await post(web + 2, 'connect')).slice(1)
    await post(
      web,
      `${id}<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[web]]></nick><pword><![CDATA[]]></pword></login></body></msg>`,
    )
    await poll(web, id, "action='logOK'")

    const room = await join(ann)
    await join(bob)
    await post(
      web + 1,
      `${id}<msg t='sys'><body action='joinRoom' r='-1'><room id='${String(room)}' pwd='' spec='0' leave='0' old='-1' /></body></msg>`,
    )
    await poll(web, id, "action='joinOK'")

    for (const text of ['one', 'two', 'three']) {
      bob.send(PublicMessageRequest.of(room, text))
    }

    bob.send(PrivateMessageRequest.of(room, accepted.id, 'psst'))
    const heard: string[][] = []
    for (const player of [ann, bob]) {
      heard.push([
        (await player.next<PublicMessage>(PublicMessage)).text,
        (await player.next<PublicMessage>(PublicMessage)).text,
        (await player.next<PublicMessage>(PublicMessage)).text,
      ])
    }

    let polled = ''
    while (!polled.includes('three')) polled += await post(web, `${id}poll`)

    expect<unknown[]>([
      heard,
      (await ann.next<PrivateMessage>(PrivateMessage)).text,
      polled.split("action='pubMsg'").length - 1,
      polled.indexOf('one') < polled.indexOf('two'),
      polled.indexOf('two') < polled.indexOf('three'),
    ]).toEqual([
      [
        ['one', 'two', 'three'],
        ['one', 'two', 'three'],
      ],
      'psst',
      3,
      true,
      true,
    ])

    await Promise.all([ann.quit(), bob.quit()])
  })

  test('sends zone and room broadcasts through the gateway in order with private messages', async (): Promise<void> => {
    const ann = await Player.named(shards.portOf(0), 'amy')
    const bob = await Player.connect(shards.portOf(2))
    const cat = await Player.named(shards.portOf(owner), 'cat')
    bob.send(LoginRequest.of('game', 'ben'))
    const ben = (await bob.next<LoginAccepted>(LoginAccepted)).id

    let room = -1
    for (const player of [ann, bob, cat]) room = await join(player)

    let rooms = 0
    const warm: (() => object)[] = [
      (): object => PublicMessageRequest.of(room, 'warm'),
      (): object => create(room, `warm${String(rooms++)}`),
    ]
    for (const packet of warm) {
      const before = await published(ann)
      let after = before
      while (after === before) {
        ann.send(packet())
        after = await published(ann)
      }
    }

    ann.send(PublicMessageRequest.of(room, 'go'))
    for (const player of [bob, cat]) await collect(player, 'go')

    const before = await published(ann)
    for (const packet of [
      create(room, 'Den'),
      PrivateMessageRequest.of(room, ben, 'first'),
      PublicMessageRequest.of(room, 'room'),
      create(room, 'Cave'),
      PrivateMessageRequest.of(room, ben, 'second'),
      PublicMessageRequest.of(room, 'end'),
    ]) {
      ann.send(packet)
    }

    expect<unknown[]>([
      await collect(bob, 'end'),
      await collect(cat, 'end'),
      (await published(ann)) - before >= 4,
    ]).toEqual([
      ['Den', 'first', 'room', 'Cave', 'second', 'end'],
      ['Den', 'room', 'Cave', 'end'],
      true,
    ])

    await Promise.all([ann.quit(), bob.quit(), cat.quit()])
  })

  test('shares one zone between workers on one port and between threads', async (): Promise<void> => {
    const everywhere = [
      ['0', '1', '2'],
      ['hello', 'hello', 'hello'],
    ]
    expect<unknown[]>([await across(shared), await across(threaded)]).toEqual([
      everywhere,
      everywhere,
    ])
  })

  test('tells a BlueBox player their session is lost once the worker holding it dies', async (): Promise<void> => {
    const witness = await Player.named(shards.portOf(2), 'witness', 'z3')
    const [shard, , pid] = await where(witness)
    const id = (await post(web + 2, 'connect')).slice(1)

    const alive = await post(web, `${id}poll`)
    const killed = performance.now()
    process.kill(Number(pid), 'SIGKILL')
    const polled = await post(web, `${id}poll`)
    const waited = performance.now() - killed
    expect<unknown[]>([
      shard,
      alive,
      polled,
      waited < 1000,
      await post(
        web,
        `${id}<msg t='sys'><body action='verChk' r='0'><ver v='166' /></body></msg>`,
      ),
    ]).toEqual(['2', BlueBox.idle, BlueBox.lost, true, BlueBox.lost])

    await witness.gone
  })
})
