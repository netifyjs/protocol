import { afterAll, describe, expect, test } from 'bun:test'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  CreateGameRequest,
  CreateGameResponse,
  ErrorCode,
  GameListEvent,
  GameListUpdateEvent,
  GameProperty,
  GetGameListRequest,
  GetGameListResponse,
  GetLobbyStatsRequest,
  GetLobbyStatsResponse,
  JoinGameRequest,
  JoinGameResponse,
  JoinLobbyRequest,
  JoinLobbyResponse,
  JoinRandomGameRequest,
  JoinRandomGameResponse,
  Lobby,
  LobbyType,
  MatchmakingMode,
  ServerRole,
} from '../../../../src/photon/balancing/index.ts'
import { PhotonValue } from '../../../../src/photon/binary/index.ts'
import { ConnectionProtocol } from '../../../../src/photon/crypto/protocol/index.ts'
import type { GameServerInfo } from '../../../../src/photon/registry/index.ts'
import {
  ADDRESS,
  enter,
  FakeGameServer,
  listed,
  outcome,
  stage,
  strike,
  table,
  token,
} from '../../../fixtures/capital/index.ts'
import { Lobbyist } from '../../../fixtures/lobbyist/index.ts'

afterAll(strike)

describe('Photon Master Server matchmaking', (): void => {
  test('lists a channel lobby per property filter and matches its games in order', async (): Promise<void> => {
    const { port, games } = await stage()
    const lobby = Lobby.of('channels', LobbyType.CHANNEL)
    const dusty = await enter(port, 'dusty')
    const first = await enter(port, 'first')
    const host = await enter(port, 'host')

    await dusty.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(
        lobby,
        null,
        table({ map: PhotonValue.string('dust') }),
      ),
      JoinLobbyResponse,
    )
    await first.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(lobby, 1),
      JoinLobbyResponse,
    )
    const empty = [
      (await dusty.next<GameListEvent>(GameListEvent)).games.size,
      (await first.next<GameListEvent>(GameListEvent)).games.size,
    ]

    for (const name of ['one', 'two']) {
      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name, lobby),
        CreateGameResponse,
      )
    }

    games.report('one', {}, { map: PhotonValue.string('dust') })
    games.report('two', {}, { map: PhotonValue.string('aztec') })
    const appeared = [
      await dusty.next<GameListUpdateEvent>(GameListUpdateEvent),
      await first.next<GameListUpdateEvent>(GameListUpdateEvent),
    ]

    const ordered = await host.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(null, MatchmakingMode.RANDOM_MATCHING, lobby),
      JoinRandomGameResponse,
    )
    const filtered = await host.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        table({ map: PhotonValue.string('aztec') }),
        MatchmakingMode.FILL_ROOM,
        lobby,
      ),
      JoinRandomGameResponse,
    )
    const queried = await host.ask<GetGameListResponse>(
      GetGameListRequest.of(lobby, 'C0 = 1'),
      GetGameListResponse,
    )

    games.report('one', {}, { map: PhotonValue.string('aztec') })
    const moved = await dusty.next<GameListUpdateEvent>(GameListUpdateEvent)
    await first.next<GameListUpdateEvent>(GameListUpdateEvent)

    games.close('one')
    const replaced = await first.next<GameListUpdateEvent>(GameListUpdateEvent)

    expect<unknown[]>([
      empty,
      appeared.map<unknown>((event: GameListUpdateEvent): unknown => [
        listed(event, 'one')?.['map'] ?? null,
        listed(event, 'two')?.['map'] ?? null,
      ]),
      [ordered.roomName, filtered.roomName],
      outcome(queried),
      [listed(moved, 'one'), listed(moved, 'two')],
      [listed(replaced, 'one'), listed(replaced, 'two')?.['map']],
    ]).toEqual([
      [0, 0],
      [
        ['dust', null],
        ['dust', null],
      ],
      ['one', 'two'],
      [ErrorCode.OPERATION_INVALID, 'Invalid lobby type 1'],
      [{ [GameProperty.REMOVED]: true }, null],
      [{ [GameProperty.REMOVED]: true }, 'aztec'],
    ])

    await Promise.all([dusty.quit(), first.quit(), host.quit()])
  })

  test('keeps a closed persistent game of an async lobby until its expiry check', async (): Promise<void> => {
    let now = 1_000_000
    const { port, games } = await stage({
      /**
       * A clock the test moves by hand
       */
      clock: (): number => now,
      /**
       * Checks kept games every few ms
       */
      gameExpiryCheckPeriod: 0.0001,
    })
    const lobby = Lobby.of('saved', LobbyType.ASYNC_RANDOM)
    const host = await enter(port, 'host')
    const guest = await enter(port, 'guest')

    /**
     * Games the async lobby holds right now
     */
    const held = async (): Promise<number> => {
      const stats = await host.ask<GetLobbyStatsResponse>(
        GetLobbyStatsRequest.of(),
        GetLobbyStatsResponse,
      )

      return stats.stats[1]?.gameCount ?? 0
    }

    for (const name of ['kept', 'resumed', 'plain']) {
      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name, lobby),
        CreateGameResponse,
      )
      games.report(name, {
        newUsers: ['host'],
        isPersistent: name !== 'plain',
        actorCount: 0,
        inactiveCount: 1,
        inactiveUsers: ['host'],
      })
      games.close(name)
    }

    const afterClose = await held()
    const resumed = await guest.ask<JoinGameResponse>(
      JoinGameRequest.master('resumed'),
      JoinGameResponse,
    )
    const gone = await guest.ask<JoinGameResponse>(
      JoinGameRequest.master('plain'),
      JoinGameResponse,
    )

    now += 60_000
    let left = await held()
    while (left > 1) {
      left = await held()
    }

    const expired = await guest.ask<JoinGameResponse>(
      JoinGameRequest.master('kept'),
      JoinGameResponse,
    )

    expect<unknown[]>([
      afterClose,
      [resumed.returnCode, resumed.address],
      gone.returnCode,
      left,
      expired.returnCode,
    ]).toEqual([
      2,
      [ErrorCode.OK, ADDRESS],
      ErrorCode.GAME_DOES_NOT_EXIST,
      1,
      ErrorCode.GAME_DOES_NOT_EXIST,
    ])

    await Promise.all([host.quit(), guest.quit()])
  })

  test('picks Game Servers by load weight, protocol and priority', async (): Promise<void> => {
    let draw = 0
    const { master, port, udp } = await stage({
      /**
       * Draws whatever the test says
       */
      random: (): number => draw,
      /**
       * Keeps the flood guard out of the way
       */
      maxTotalJoinRequests: 1_000,
    })
    const feed = master.feed

    /**
     * A server known by the address it gives TCP and UDP clients
     * @param id name of the server and host part of its address
     * @param overrides load, priority and protocols
     */
    const server = (
      id: string,
      overrides: Partial<GameServerInfo>,
    ): FakeGameServer =>
      new FakeGameServer(feed, id, {
        addresses: {
          [ConnectionProtocol.UDP]: { ipv4: id, ipv6: null, hostname: null },
          [ConnectionProtocol.TCP]: { ipv4: id, ipv6: null, hostname: null },
        },
        loadLevels: 10,
        ...overrides,
      }).register()

    feed.unregister('gs-1')
    const idle = server('idle', {})
    const busy = server('busy', { loadLevel: 5 })
    const swamped = server('swamped', { loadLevel: 9 })
    server('spare', { priority: 1 })
    const datagrams = server('datagrams', {
      protocols: [ConnectionProtocol.UDP],
    })

    const tcp = await enter(port, 'tcp')
    const other = await Lobbyist.beam(udp, ServerRole.MASTER)
    await other.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token('udp')),
      AuthenticateResponse,
    )

    let count = 0

    /**
     * Where a new game lands for one draw out of 49
     * @param client who creates it
     * @param step the draw, counted in weight units
     */
    const place = async (client: Lobbyist, step: number): Promise<string> => {
      draw = (step + 0.5) / 49
      count += 1

      const created = await client.ask<CreateGameResponse>(
        CreateGameRequest.master(`game-${String(count)}`),
        CreateGameResponse,
      )

      return created.address ?? String(created.returnCode)
    }

    const tally = new Map<string, number>()
    for (let step = 0; step < 49; step += 1) {
      const address = await place(tcp, step)
      tally.set(address, (tally.get(address) ?? 0) + 1)
    }

    const edges = [
      await place(tcp, 19),
      await place(tcp, 20),
      await place(tcp, 28),
      await place(tcp, 29),
      await place(other, 28),
      await place(other, 29),
    ]

    datagrams.report(`game-${String(count)}`, { newUsers: ['udp'] })
    const joined = await tcp.ask<JoinGameResponse>(
      JoinGameRequest.master(`game-${String(count)}`),
      JoinGameResponse,
    )
    const random = await tcp.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(),
      JoinRandomGameResponse,
    )
    const unreachable = [outcome(joined), random.returnCode]

    for (const full of [idle, busy, datagrams]) {
      feed.load({ ...full.info, loadLevel: 9 })
    }

    const steppedUp = [await place(tcp, 0), await place(tcp, 48)]
    feed.load(idle.info)
    feed.load({ ...swamped.info, loadLevel: 0 })
    const steppedDown = [await place(tcp, 0), await place(tcp, 48)]

    const last = `game-${String(count)}`
    idle.report('game-1', { newUsers: ['tcp'] })
    swamped.report(last, { newUsers: ['tcp'] })
    feed.load({ ...idle.info, state: 1 })
    feed.load({ ...swamped.info, state: 2 })

    const rotated = await place(tcp, 0)
    const parked = await other.ask<JoinGameResponse>(
      JoinGameRequest.master('game-1'),
      JoinGameResponse,
    )
    const lost = await other.ask<JoinGameResponse>(
      JoinGameRequest.master(last),
      JoinGameResponse,
    )

    expect<unknown[]>([
      [...tally.entries()],
      edges,
      unreachable,
      steppedUp,
      steppedDown,
      [rotated, parked.address, lost.returnCode],
    ]).toEqual([
      [
        ['idle', 40],
        ['busy', 9],
      ],
      ['idle', 'busy', 'busy', 'idle', 'busy', 'datagrams'],
      [
        [
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to get GS for game. It is on GS which does not support protcol Tcp ',
        ],
        ErrorCode.NO_RANDOM_MATCH_FOUND,
      ],
      ['spare', 'spare'],
      ['idle', 'swamped'],
      ['spare', 'idle', ErrorCode.GAME_DOES_NOT_EXIST],
    ])

    await Promise.all([tcp.quit(), other.quit()])
  })
})
