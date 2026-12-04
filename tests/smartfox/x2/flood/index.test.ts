import { describe, expect, test } from 'bun:test'

import {
  ServerBootstrap,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  ClientDisconnectionEvent,
  type CounterStore,
  DisconnectionReason,
  ExtensionRequest,
  type FloodFilterConfig,
  GenericMessageRequest,
  GenericMessageResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  type Member,
  SfsObject,
  SmartFox2X,
  type SmartFox2XCodec,
  Zones,
} from '../../../../src/smartfox/x2/index.ts'
import { FlakyCounters, Notes } from '../../../fixtures/tally/index.ts'
import { Visitor } from '../../../fixtures/visitor/index.ts'

/**
 * A server and the zones behind it
 */
type Host = {
  /**
   * The zones under test
   */
  readonly zones: Zones

  /**
   * The listening server
   */
  readonly server: ServerChannel
}

/**
 * Starts a server whose game zone limits private messages
 * @param flood how flooding is dealt with
 * @param logger hears about dropped requests and a store that fails
 * @param counters where requests are counted, or null
 */
const host = async (
  flood: FloodFilterConfig,
  logger: Notes,
  counters: CounterStore | null = null,
): Promise<Host> => {
  const protocol = SmartFox2X.server()
  const zones = Zones.of(protocol, {
    game: {
      rooms: [{ name: 'Lobby' }],
      flood,
      logger,
      ...(counters === null ? {} : { counters }),
    },
  })
  const dispatcher = zones.serve(PacketDispatcher.of<Member>())

  const server = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      channel.pipeline
        .addLast<SmartFox2XCodec>('smartfox', protocol.codec())
        .addLast<PacketDispatcher<Member>>('zone', dispatcher)
    })
    .bind({
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Any free port
       */
      port: 0,
    })

  return { zones, server }
}

/**
 * Logs in fresh, whispers to themselves, joins the lobby and gives what came back
 * @param at the server to connect to
 * @param text what to whisper
 */
const say = async (at: Host, text: string): Promise<string[]> => {
  const visitor = await Visitor.named(at.server.port, 'ann')
  visitor.send(GenericMessageRequest.privateMessage(text, visitor.id))
  visitor.send(JoinRoomRequest.byName('Lobby'))

  const heard = await visitor.until<JoinRoomResponse>(JoinRoomResponse)
  await visitor.quit()

  return heard.map((packet: object): string =>
    packet instanceof GenericMessageResponse ? packet.message : 'joined',
  )
}

describe('SmartFoxServer 2X flood filter', (): void => {
  test('drops requests over the limit and bans after enough of them', async (): Promise<void> => {
    const notes = new Notes()
    const { zones, server } = await host(
      {
        limits: { PrivateMessage: 1 },
        maxFloodingAttempts: 2,
        delaySeconds: 0,
        logFloodingAttempts: true,
      },
      notes,
    )

    const ann = await Visitor.named(server.port, 'ann')
    for (let line = 0; line < 8; line++) {
      ann.send(GenericMessageRequest.privateMessage('hello', ann.id))
    }

    const end = await ann.next<ClientDisconnectionEvent>(
      ClientDisconnectionEvent,
    )
    const heard: string[] = []
    while (heard.at(-1) !== 'Too much flooding, you are banned') {
      heard.push(
        (await ann.next<GenericMessageResponse>(GenericMessageResponse))
          .message,
      )
    }

    expect<unknown[]>([
      end.reason,
      heard[0],
      heard.length < 8,
      notes.warnings.slice(0, 2),
    ]).toEqual([
      DisconnectionReason.BAN,
      'hello',
      true,
      ['Request was dropped: unknown', 'Request was dropped: unknown'],
    ])

    await zones.shutdown()
    await server.close()
  })

  test('bans a player who keeps sending extension requests nobody handles', async (): Promise<void> => {
    const { zones, server } = await host(
      { limits: {}, maxUnknownReqRate: 1, maxFloodingAttempts: 2 },
      new Notes(),
    )

    const ann = await Visitor.named(server.port, 'ann')
    for (let request = 0; request < 8; request++) {
      ann.send(ExtensionRequest.of('nothing', SfsObject.of()))
    }

    const told = await ann.next<GenericMessageResponse>(GenericMessageResponse)
    expect<string>(told.message).toBe('Too much flooding, you are banned')

    await ann.quit()
    await zones.shutdown()
    await server.close()
  })

  test('refuses to share the rate with no counter store', (): void => {
    expect((): Zones =>
      Zones.of(SmartFox2X.server(), {
        game: { flood: { limits: {}, shared: true } },
      }),
    ).toThrow(new RangeError('Counter store is missing'))
  })

  test('counts requests across reconnects and servers, answers in order, and lets requests through with a log once the store breaks', async (): Promise<void> => {
    const counters = new FlakyCounters()
    const notes = new Notes()
    const flood: FloodFilterConfig = {
      limits: { PrivateMessage: 2 },
      shared: true,
      logFloodingAttempts: false,
    }
    const first = await host(flood, notes, counters)
    const second = await host(flood, notes, counters)

    counters.delay = 20
    const heard = [
      await say(first, 'one'),
      await say(second, 'two'),
      await say(first, 'three'),
    ]
    expect<unknown[]>([heard, notes.warnings]).toEqual([
      [['one', 'joined'], ['two', 'joined'], ['joined']],
      [],
    ])

    counters.broken = true
    expect<unknown[]>([
      await say(second, 'four'),
      notes.warnings.includes('Counter store failed: Store is unreachable'),
    ]).toEqual([['four', 'joined'], true])

    await Promise.all([first.zones.shutdown(), second.zones.shutdown()])
    await Promise.all([first.server.close(), second.server.close()])
  })
})
