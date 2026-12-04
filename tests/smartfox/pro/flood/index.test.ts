import { describe, expect, test } from 'bun:test'

import {
  ServerBootstrap,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  AdminMessage,
  LoginAccepted,
  LoginRequest,
  PrivateMessage,
  PrivateMessageRequest,
  RoundTripReply,
  RoundTripRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  Zones,
} from '../../../../src/smartfox/pro/index.ts'
import { Player } from '../../../fixtures/player/index.ts'
import { FlakyCounters, Notes } from '../../../fixtures/tally/index.ts'

/**
 * Starts a server whose game zone counts chat lines in a store
 * @param counters where lines are counted
 * @param logger hears about a store that fails
 */
const host = async (
  counters: FlakyCounters,
  logger: Notes,
): Promise<ServerChannel> => {
  const protocol = SmartFoxPro.server()
  const zones = Zones.of(protocol, {
    game: {
      flood: { gap: 60_000, tolerance: 1, repeats: 1, shared: true },
      counters,
      logger,
    },
  })
  const dispatcher = zones.serve(PacketDispatcher.of<User>())

  return new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      channel.pipeline
        .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
        .addLast<PacketDispatcher<User>>('zone', dispatcher)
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
}

/**
 * Logs in fresh, says one line and gives what came back before a ping's reply
 * @param server where to connect
 * @param text the line
 */
const say = async (server: ServerChannel, text: string): Promise<string[]> => {
  const player = await Player.connect(server.port)
  player.send(LoginRequest.of('game', 'ann'))
  const login = await player.next<LoginAccepted>(LoginAccepted)

  player.send(PrivateMessageRequest.of(-1, login.id, text))
  player.send(RoundTripRequest.of())
  const heard = await player.until<RoundTripReply>(RoundTripReply)
  await player.quit()

  return heard.map((packet: object): string => {
    if (packet instanceof PrivateMessage) return packet.text
    if (packet instanceof AdminMessage) return `server: ${packet.text}`

    return 'pong'
  })
}

describe('SmartFoxServer Pro with a shared flood rate', (): void => {
  test('refuses to share the rate with no counter store', (): void => {
    expect((): Zones =>
      Zones.of(SmartFoxPro.server(), { game: { flood: { shared: true } } }),
    ).toThrow(new RangeError('Counter store is missing'))
  })

  test('counts lines and repeats across reconnects and servers, answers in order, and lets lines through with a log once the store breaks', async (): Promise<void> => {
    const counters = new FlakyCounters()
    const notes = new Notes()
    const first = await host(counters, notes)
    const second = await host(counters, notes)
    const warning = 'server: No flooding allowed!)'

    counters.delay = 20
    const heard = [
      await say(first, 'one'),
      await say(second, 'two'),
      await say(first, 'three'),
      await say(second, 'again'),
      await say(first, 'again'),
    ]
    expect<unknown[]>([heard, notes.warnings]).toEqual([
      [
        ['one', 'pong'],
        ['two', 'pong'],
        [warning, 'pong'],
        ['again', 'pong'],
        [warning, 'pong'],
      ],
      [],
    ])

    counters.broken = true
    expect<unknown[]>([await say(second, 'four'), notes.warnings]).toEqual([
      ['four', 'pong'],
      ['Counter store failed: Store is unreachable'],
    ])

    await Promise.all([first.close(), second.close()])
  })
})
