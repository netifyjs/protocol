import { afterAll, describe, expect, test } from 'bun:test'

import { ByteBuf, Cluster, WorkerGroup } from '@netifyjs/netify'
import * as SFS2X from 'sfs2x-api'

import {
  ExtensionRequest,
  ExtensionResponse,
  GenericMessageRequest,
  GenericMessageResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  LoginRequest,
  LoginResponse,
  PacketCipher,
  SfsObject,
  SmartFox2X,
  SmartFox2XCodec,
  WebHandler,
} from '../../../../src/smartfox/x2/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'
import { OfficialClient } from '../../../fixtures/official/index.ts'
import { Poller } from '../../../fixtures/poller/index.ts'
import { Visitor } from '../../../fixtures/visitor/index.ts'

const script = `${import.meta.dir}/../../../fixtures/realm/index.ts`
const port = Harbour.free()
const web = Harbour.free()
const threaded = Harbour.free()

const cluster = new Cluster({
  /**
   * The 2X server
   */
  script,
  /**
   * All on one port
   */
  workers: 3,
  /**
   * Shared ports and a thread that checks passwords
   */
  env: { PORT: String(port), WEB: String(web), POOL: '1' },
}).start()
await cluster.whenReady()

const group = new WorkerGroup({
  /**
   * The 2X server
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
 * Asks a server which shard and process answered
 * @param visitor who's asking
 * @param command front before login, where after
 */
const probe = async (visitor: Visitor, command: string): Promise<SfsObject> => {
  visitor.send(ExtensionRequest.of(command, SfsObject.of()))

  return (await visitor.next<ExtensionResponse>(ExtensionResponse)).params
}

/**
 * One visitor connected to each shard
 * @param at where the server listens
 */
const spread = async (at: number): Promise<Visitor[]> => {
  const fronts: (Visitor | undefined)[] = [undefined, undefined, undefined]

  for (let tries = 0; tries < 300 && fronts.includes(undefined); tries++) {
    const visitor = await Visitor.connect(at).catch((): null => null)
    if (visitor === null) {
      await Bun.sleep(20)
      continue
    }

    const shard = (await probe(visitor, 'front')).getInt('shard') ?? -1
    if (fronts[shard] === undefined) fronts[shard] = visitor
    else await visitor.quit()
  }

  return fronts.filter(
    (visitor: Visitor | undefined): visitor is Visitor => visitor !== undefined,
  )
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
 * The next message a visitor hears
 * @param visitor who's listening
 */
const hear = async (visitor: Visitor): Promise<string> =>
  (await visitor.next<GenericMessageResponse>(GenericMessageResponse)).message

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
 * Logs into a zone as soon as its shard takes sessions
 * @param zone which zone
 */
const settle = async (zone: string): Promise<number[]> => {
  for (;;) {
    const visitor = await Visitor.connect(port).catch((): null => null)
    const login =
      visitor === null
        ? null
        : await Promise.race([
            visitor.login('settler', zone),
            visitor.gone.then((): null => null),
          ])
    if (visitor !== null && login !== null) {
      const here = await probe(visitor, 'where')
      await visitor.quit()

      return [here.getInt('shard') ?? -1, here.getInt('pid') ?? -1]
    }

    await visitor?.quit()
    await Bun.sleep(50)
  }
}

afterAll(async (): Promise<void> => {
  await Promise.all([cluster.stop(), group.stop()])
})

describe('SmartFoxServer 2X on a cluster sharing one port', (): void => {
  test('logs players on every worker into one zone and lets them chat', async (): Promise<void> => {
    const visitors = await spread(port)
    expect<number>(visitors.length).toBe(3)

    const placed: number[][] = []
    let room = -1
    for (const [index, visitor] of visitors.entries()) {
      visitor.channel?.writeAndFlushSync(
        pack([
          LoginRequest.of('z1', `player${String(index)}`),
          ExtensionRequest.of('where', SfsObject.of()),
          JoinRoomRequest.of(null, 'Lobby'),
        ]),
      )
      const login = await visitor.next<LoginResponse>(LoginResponse)
      const here = (await visitor.next<ExtensionResponse>(ExtensionResponse))
        .params
      const joined = await visitor.next<JoinRoomResponse>(JoinRoomResponse)

      visitor.id = login.id
      room = joined.room?.id ?? -1
      placed.push([here.getInt('shard') ?? -1, here.getInt('front') ?? -1])
    }

    expect<number[][]>(placed).toEqual([
      [1, 0],
      [1, 1],
      [1, 2],
    ])
    expect<number>(
      new Set<number>(visitors.map((visitor: Visitor): number => visitor.id))
        .size,
    ).toBe(3)

    const [first, second, third] = visitors
    const outsider = await Visitor.named(port, 'outsider', 'z2')
    const elsewhere = await join(outsider)
    first?.send(GenericMessageRequest.publicMessage('to the room', room, 0))
    expect<string[]>(await Promise.all(visitors.map(hear))).toEqual([
      'to the room',
      'to the room',
      'to the room',
    ])

    first?.send(GenericMessageRequest.privateMessage('to you', third?.id ?? -1))
    outsider.send(GenericMessageRequest.publicMessage('alone', elsewhere, 0))
    expect<unknown[]>([
      third === undefined ? null : await hear(third),
      await hear(outsider),
    ]).toEqual(['to you', 'alone'])

    let official: OfficialClient | null = null
    let front: number | undefined = 1
    for (let tries = 0; tries < 60 && front === 1; tries++) {
      official?.sfs.disconnect()
      official = await OfficialClient.named(
        web,
        `official${String(tries)}`,
        'z1',
      )
      front = (
        await official.ask(
          new SFS2X.ExtensionRequest('where', new SFS2X.SFSObject()),
          SFS2X.SFSEvent.EXTENSION_RESPONSE,
        )
      ).params?.getInt('front')
    }

    await official?.ask(
      new SFS2X.JoinRoomRequest('Lobby'),
      SFS2X.SFSEvent.ROOM_JOIN,
    )
    second?.send(GenericMessageRequest.publicMessage('over websocket', room, 0))
    const spoken = await official?.next(SFS2X.SFSEvent.PUBLIC_MESSAGE)
    expect<unknown[]>([front === 1, spoken?.message]).toEqual([
      false,
      'over websocket',
    ])

    official?.sfs.disconnect()
    await Promise.all(
      [...visitors, outsider].map((visitor: Visitor): Promise<void> =>
        visitor.quit(),
      ),
    )
  })

  test('encrypts and tunnels sessions through whichever worker takes the web request', async (): Promise<void> => {
    const visitors = await spread(port)
    const names: string[] = []
    for (const [index, visitor] of visitors.entries()) {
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
          body: new URLSearchParams({ [WebHandler.tokenField]: visitor.token }),
          /**
           * A new connection each time
           */
          keepalive: false,
        },
      )
      if (visitor.channel === null) throw new Error('Channel is missing')

      SmartFox2XCodec.secure(
        visitor.channel,
        PacketCipher.parse(await response.text()),
      )
      names.push((await visitor.login(`hidden${String(index)}`, 'z2')).name)
    }

    const poller = await Poller.connect(web, web)
    await poller.send(web, LoginRequest.of('z0', 'poller'))
    const login = await poller.next<LoginResponse>(web, LoginResponse)
    await poller.send(web, ExtensionRequest.of('where', SfsObject.of()))
    const here = await poller.next<ExtensionResponse>(web, ExtensionResponse)
    expect<unknown[]>([names, login.name, here.params.getInt('shard')]).toEqual(
      [['hidden0', 'hidden1', 'hidden2'], 'poller', 0],
    )

    await poller.quit(web)
    await Promise.all(
      visitors.map((visitor: Visitor): Promise<void> => visitor.quit()),
    )
  })

  test('checks a password on a pool thread without mixing up the packets behind it or holding others up', async (): Promise<void> => {
    const [member, guest] = await spread(port)
    if (member === undefined || guest === undefined) {
      throw new Error('Workers are missing')
    }

    await guest.login('guest', 'z1')
    member.channel?.writeAndFlushSync(
      pack([
        LoginRequest.hashed('z1', 'member', 'secret', member.token),
        ExtensionRequest.of('slow', SfsObject.of().putInt('n', 1)),
        ExtensionRequest.of('where', SfsObject.of()),
      ]),
    )
    const quick = await Promise.race([
      probe(guest, 'where').then((): string => 'guest'),
      member.next<LoginResponse>(LoginResponse).then((): string => 'member'),
    ])
    const order = [
      (await member.next<ExtensionResponse>(ExtensionResponse)).command,
      (await member.next<ExtensionResponse>(ExtensionResponse)).command,
    ]

    const wrong = await Visitor.connect(port)
    wrong.send(LoginRequest.hashed('z1', 'wrong', 'a guess', wrong.token))
    const refused = await wrong.next<LoginResponse>(LoginResponse)
    expect<unknown[]>([quick, order, refused.error === null]).toEqual([
      'guest',
      ['slow', 'where'],
      false,
    ])

    await Promise.all([member.quit(), guest.quit(), wrong.quit()])
  })

  test('hangs up on players if their zone dies, takes them again once it is back and reloads without dropping the port', async (): Promise<void> => {
    const visitors = await spread(port)
    for (const [index, visitor] of visitors.entries()) {
      await visitor.login(`doomed${String(index)}`, 'z1')
    }

    const [first, , third] = visitors
    if (first === undefined) throw new Error('Workers are missing')

    const pid = (await probe(first, 'where')).getInt('pid') ?? -1
    process.kill(pid, 'SIGKILL')
    await Promise.all([first.gone, third?.gone])

    const [shard, revived] = await settle('z1')
    expect<unknown[]>([
      shard,
      revived === pid,
      cluster.stats.restarts,
      first.errors.length,
    ]).toEqual([1, false, 1, 0])

    const staying = await Visitor.named(port, 'staying', 'z1')
    const reloading = cluster.reload()
    await staying.gone
    await reloading

    const reached: unknown[][] = []
    const reloaded = await spread(port)
    for (const [index, visitor] of reloaded.entries()) {
      await visitor.login(`reloaded${String(index)}`, 'z1')
      const here = await probe(visitor, 'where')
      reached.push([
        here.getInt('shard'),
        here.getInt('front'),
        here.getInt('pid') === revived,
      ])
    }

    expect<unknown[][]>(reached).toEqual([
      [1, 0, false],
      [1, 1, false],
      [1, 2, false],
    ])

    await Promise.all(
      reloaded.map((visitor: Visitor): Promise<void> => visitor.quit()),
    )
  })
})

describe('SmartFoxServer 2X on threads', (): void => {
  test('logs players on every thread into one zone and lets them chat', async (): Promise<void> => {
    const visitors = await spread(threaded)
    expect<number>(visitors.length).toBe(3)

    let room = -1
    for (const [index, visitor] of visitors.entries()) {
      await visitor.login(`thread${String(index)}`, 'z2')
      room = await join(visitor)
    }

    const [first] = visitors
    if (first === undefined) throw new Error('Threads are missing')

    first.send(GenericMessageRequest.publicMessage('threads', room, 0))
    expect<unknown[]>([
      (await probe(first, 'where')).getInt('shard'),
      await Promise.all(visitors.map(hear)),
    ]).toEqual([2, ['threads', 'threads', 'threads']])

    await Promise.all(
      visitors.map((visitor: Visitor): Promise<void> => visitor.quit()),
    )
  })
})
