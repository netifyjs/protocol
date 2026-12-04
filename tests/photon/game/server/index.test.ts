import { afterAll, describe, expect, test } from 'bun:test'

import {
  AuthEvent,
  AuthenticateRequest,
  CustomEvent,
  DebugGameRequest,
  DebugGameResponse,
  ErrorCode,
  ErrorMessage,
  EventCaching,
  LeaveEvent,
  type PacketAdapter,
  RaiseEventRequest,
  ReceiverGroup,
  SetPropertiesRequest,
  Travel,
} from '../../../../src/photon/balancing/index.ts'
import { PhotonValue } from '../../../../src/photon/binary/index.ts'
import type { GameSettings } from '../../../../src/photon/game/index.ts'
import type { GameServerInfo } from '../../../../src/photon/registry/index.ts'
import { Subprotocol } from '../../../../src/photon/websocket/subprotocol/index.ts'
import {
  Arcade,
  founding,
  seat,
  single,
  verdict,
} from '../../../fixtures/arcade/index.ts'

const opened: Arcade[] = []

/**
 * A Game Server that's closed after the tests
 * @param settings how the server is set up
 */
const open = (settings: GameSettings = {}): Arcade => {
  const arcade = Arcade.open(settings)
  opened.push(arcade)

  return arcade
}

afterAll(async (): Promise<void> => {
  for (const arcade of opened) {
    await arcade.close()
  }
})

describe('Photon Game Server settings', (): void => {
  test('advertises its addresses in every form', (): void => {
    const full = open({
      /**
       * Fixed for the report
       */
      id: 'full',
      /**
       * A private IPv4 address
       */
      address: '10.0.0.5',
      /**
       * A link-local IPv6 address
       */
      addressV6: 'fe80::1',
      /**
       * A name clients resolve
       */
      hostname: 'game.example',
      /**
       * No TCP listener
       */
      tcpPort: null,
      /**
       * Filled second
       */
      priority: 2,
      /**
       * UDP and WebSocket only
       */
      protocols: [0, 4],
    })
    const bare = open({
      /**
       * Fixed for the report
       */
      id: 'bare',
      /**
       * No UDP listener
       */
      udpPort: null,
      /**
       * No WebSocket listener
       */
      webSocketPort: null,
    })

    expect<(GameServerInfo | undefined)[]>([
      full.feed.servers[0],
      bare.feed.servers[0],
    ]).toEqual([
      {
        id: 'full',
        addresses: {
          0: {
            ipv4: '10.0.0.5:5056',
            ipv6: '[fe80::1]:5056',
            hostname: 'game.example:5056',
          },
          4: {
            ipv4: 'ws://10.0.0.5:9091',
            ipv6: 'ws://[fe80::1]:9091',
            hostname: 'ws://game.example:9091',
          },
          5: {
            ipv4: null,
            ipv6: null,
            hostname: 'wss://game.example:19091',
          },
        },
        protocols: [0, 4],
        priority: 2,
        loadLevel: 0,
        loadLevels: 10,
        state: 0,
        peerCount: 0,
        gameCount: 0,
      },
      {
        id: 'bare',
        addresses: {
          1: { ipv4: '127.0.0.1:4531', ipv6: null, hostname: null },
          5: { ipv4: null, ipv6: null, hostname: null },
        },
        protocols: null,
        priority: 0,
        loadLevel: 0,
        loadLevels: 10,
        state: 0,
        peerCount: 0,
        gameCount: 0,
      },
    ])
  })

  test('limits forwarded operations per second and describes rooms when allowed', async (): Promise<void> => {
    const arcade = open({
      /**
       * One forwarded operation a second
       */
      httpForwardLimit: 1,
      /**
       * Clients may ask for debug text
       */
      allowDebugGame: true,
    })
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const closed = await open().dial('ann')

    /**
     * An event with the forward flag set
     * @param code event code
     */
    const forwarded = (code: number): RaiseEventRequest =>
      RaiseEventRequest.of(
        code,
        null,
        EventCaching.DO_NOT_CACHE,
        ReceiverGroup.OTHERS,
        null,
        0,
        1,
      )

    await seat(founding('relay'), ann, bob)

    await ann.send(forwarded(1))
    const first = await bob.next()
    const second = await ann.ask(forwarded(2))
    const third = await ann.ask(
      SetPropertiesRequest.room(single('a', PhotonValue.int(1)), null, 1),
    )
    await ann.send(RaiseEventRequest.of(3))
    const plain = await bob.next()
    arcade.clock.advance(1000)
    await ann.send(forwarded(4))
    const later = await bob.next()

    const described = await ann.ask(DebugGameRequest.of('relay'))
    const unknown = await ann.ask(DebugGameRequest.of('nowhere'))
    const denied = await closed.ask(DebugGameRequest.of('relay'))

    expect<PacketAdapter[]>([first, plain, later]).toEqual([
      CustomEvent.of(1, 1),
      CustomEvent.of(3, 1),
      CustomEvent.of(4, 1),
    ])
    expect<unknown[]>([
      verdict(second),
      verdict(third),
      described instanceof DebugGameResponse ? described.info : null,
      verdict(unknown),
      verdict(denied),
    ]).toEqual([
      [
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
      ],
      [
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
      ],
      'Game relay: actors=2, inactive=0, master=1, open=true, visible=true, cached=0',
      [ErrorCode.GAME_DOES_NOT_EXIST, ErrorMessage.GAME_ID_DOES_NOT_EXIST],
      [ErrorCode.OPERATION_DENIED, ErrorMessage.NOT_AUTHORIZED],
    ])
  })

  test('refuses plain connections when it wants secure ones and serves WebSocket clients over TLS', async (): Promise<void> => {
    const arcade = open({
      /**
       * Only encrypted transports may log in
       */
      requireSecureConnection: true,
    })
    const plain = await arcade.knock()
    const refused = await plain.ask(
      AuthenticateRequest.token(arcade.ticket('sam')),
    )
    const unauthorised = await plain.ask(founding('vault'))

    arcade.clock.advance(3000)
    await plain.channel.closed

    const ann = await arcade.browse('ann', Subprotocol.GP_BINARY_V18, true)
    const web = await arcade.browse('web', Subprotocol.JSON, true)
    await seat(founding('vault'), ann, web)
    await ann.send(RaiseEventRequest.of(1, PhotonValue.string('over tls')))
    const heard = await web.next()
    await web.send(RaiseEventRequest.of(2, PhotonValue.string('json too')))
    const answered = await ann.next()

    expect<unknown[]>([
      verdict(refused),
      verdict(unauthorised),
      heard,
      answered,
    ]).toEqual([
      [
        ErrorCode.SECURE_CONNECTION_REQUIRED,
        ErrorMessage.SECURE_CONNECTION_REQUIRED,
      ],
      [ErrorCode.OPERATION_DENIED, ErrorMessage.NOT_AUTHORIZED],
      CustomEvent.of(1, 1, PhotonValue.string('over tls')),
      CustomEvent.of(2, 2, PhotonValue.string('json too')),
    ])
  })

  test('drops a quiet TCP client and leaves a UDP client alone', async (): Promise<void> => {
    const arcade = open({
      /**
       * Short enough to wait for
       */
      inactivityTimeout: 100,
    })
    const bob = await arcade.beam('bob')
    const ann = await arcade.dial('ann')

    await seat(founding('doze'), bob, ann)
    await ann.channel.closed
    const left = await bob.next()

    expect<unknown[]>([left, bob.channel.isActive, await bob.idle()]).toEqual([
      LeaveEvent.of(2, [1]),
      true,
      true,
    ])
  })

  test('removes players whose connection or operations went quiet', async (): Promise<void> => {
    /**
     * Lets one of two players go quiet for a minute
     * @param settings limits of the server
     */
    const quiet = async (settings: GameSettings): Promise<unknown[]> => {
      const arcade = open({
        ...settings,
        /**
         * The real idle watch stays out of it
         */
        inactivityTimeout: 0,
      })
      const ann = await arcade.dial('ann')
      const bob = await arcade.dial('bob')

      await seat(founding('nap'), ann, bob)
      arcade.clock.advance(59_000)
      const early = await bob.idle()
      arcade.clock.advance(1000)
      const left = await bob.next()
      await ann.channel.closed

      return [early, left, await bob.idle()]
    }

    const untouched = await quiet({
      /**
       * Half a minute without data is too long
       */
      lastTouchLimit: 30,
    })
    const inactive = await quiet({
      /**
       * Data may stay away for a long time
       */
      lastTouchLimit: 1000,
      /**
       * 36 seconds without an operation is too long
       */
      noActivityLimit: 0.01,
    })

    expect<unknown[][]>([untouched, inactive]).toEqual([
      [true, LeaveEvent.of(1, [2], false, 2), true],
      [true, LeaveEvent.of(1, [2], false, 2), true],
    ])
  })

  test('renews a token that runs out soon and relays encrypted events encrypted', async (): Promise<void> => {
    const arcade = open()
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const cat = await arcade.dial('cat')
    const secret = PhotonValue.string('secret')

    await seat(founding('safe'), ann, bob, cat)
    await ann.encrypt()
    await bob.encrypt()

    await ann.send(
      RaiseEventRequest.of(1, secret).via(Travel.reliable(0, true)),
    )
    const sealed = [await bob.next(), await cat.next(), await ann.idle()]

    arcade.clock.advance(1_300_000)
    await ann.send(RaiseEventRequest.of(2))
    const renewed = await ann.next()
    await ann.send(RaiseEventRequest.of(3))
    const text =
      renewed instanceof AuthEvent ? (renewed.token?.text() ?? null) : null
    const token = arcade.authority.verify(text).token

    expect<unknown[]>(sealed).toEqual([
      CustomEvent.of(1, 1, secret).via(Travel.reliable(0, true)),
      CustomEvent.of(1, 1, secret),
      true,
    ])
    expect<unknown[]>([
      token?.userId,
      (token?.expireAt ?? 0) - arcade.clock.now(),
      await ann.idle(),
    ]).toEqual(['ann', 1_800_000, true])
  })
})
