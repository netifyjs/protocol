import { afterAll, describe, expect, test } from 'bun:test'

import { TokenKeys } from '../../../src/photon/authentication/index.ts'
import {
  AppStatsEvent,
  AuthenticateRequest,
  AuthenticateResponse,
  CreateGameRequest,
  CreateGameResponse,
  Credentials,
  ErrorCode,
  ErrorMessage,
  FindFriendsOption,
  FindFriendsRequest,
  FindFriendsResponse,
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
  JoinMode,
  JoinRandomGameRequest,
  JoinRandomGameResponse,
  Lobby,
  LobbyStat,
  LobbyStatsEvent,
  LobbyType,
  MatchmakingMode,
  RoomOptions,
  ServerRole,
  ServerSettingsRequest,
} from '../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
} from '../../../src/photon/binary/index.ts'
import {
  ADDRESS,
  encoded,
  enter,
  keys,
  listed,
  outcome,
  stage,
  strike,
  table,
  token,
} from '../../fixtures/capital/index.ts'
import { Lobbyist } from '../../fixtures/lobbyist/index.ts'

afterAll(strike)

describe('Photon Master Server', (): void => {
  test('lets clients in by token and turns operations away before that', async (): Promise<void> => {
    const { port } = await stage()
    const client = await Lobbyist.connect(port, ServerRole.MASTER)

    const early = await client.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(),
      JoinLobbyResponse,
    )
    const forged = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.token(PhotonValue.string('not a token')),
      AuthenticateResponse,
    )
    const welcome = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token('alice')),
      AuthenticateResponse,
    )
    const again = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token('alice')),
      AuthenticateResponse,
    )

    const guest = await Lobbyist.connect(port, ServerRole.MASTER)
    const plain = await guest.ask<AuthenticateResponse>(
      AuthenticateRequest.full(Credentials.of('app', '1.0')),
      AuthenticateResponse,
    )
    const renewed = TokenKeys.authority(keys, TokenKeys.MASTER)?.verify(
      welcome.grant?.token?.text() ?? null,
    ).token

    expect<unknown[]>([
      [early.returnCode, early.debugMessage],
      [forged.returnCode, forged.debugMessage],
      [welcome.returnCode, welcome.grant?.userId, welcome.grant?.position],
      renewed?.userId,
      [again.returnCode, again.debugMessage],
      [plain.returnCode, plain.grant?.userId?.length, plain.grant?.position],
    ]).toEqual([
      [ErrorCode.OPERATION_DENIED, ErrorMessage.NOT_AUTHORIZED],
      [
        ErrorCode.INVALID_AUTHENTICATION,
        ErrorMessage.AUTH_TOKEN_TYPE_NOT_SUPPORTED,
      ],
      [ErrorCode.OK, 'alice', 0],
      'alice',
      [ErrorCode.OPERATION_DENIED, ErrorMessage.ALREADY_AUTHENTICATED],
      [ErrorCode.OK, 36, null],
    ])

    await Promise.all([client.quit(), guest.quit()])
  })

  test('sends a lobby its game list and the changes a Game Server reports', async (): Promise<void> => {
    const { port, games } = await stage()
    const watcher = await enter(port, 'watcher')
    const creator = await enter(port, 'creator')

    const joined = await watcher.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(),
      JoinLobbyResponse,
    )
    const empty = await watcher.next<GameListEvent>(GameListEvent)
    const created = await creator.ask<CreateGameResponse>(
      CreateGameRequest.master('arena'),
      CreateGameResponse,
    )

    games.report(
      'arena',
      {
        newUsers: ['creator'],
        maxPlayers: 4,
      },
      { map: PhotonValue.string('dust'), secret: PhotonValue.int(7) },
    )
    const appeared =
      await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)

    games.report('arena', { isVisible: false })
    const hidden = await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)

    games.report('arena', {
      isVisible: true,
      actorCount: 2,
      propertyFilter: encoded(PhotonValue.objects([PhotonValue.string('map')])),
    })
    const back = await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)

    games.close('arena')
    const closed = await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)
    const recreated = await creator.ask<CreateGameResponse>(
      CreateGameRequest.master('arena'),
      CreateGameResponse,
    )

    expect<unknown[]>([
      joined.returnCode,
      empty.games.size,
      [created.returnCode, created.address, created.roomName],
      listed(appeared, 'arena'),
      listed(hidden, 'arena'),
      listed(back, 'arena'),
      listed(closed, 'arena'),
      recreated.returnCode,
    ]).toEqual([
      ErrorCode.OK,
      0,
      [ErrorCode.OK, ADDRESS, 'arena'],
      {
        map: 'dust',
        secret: 7,
        [GameProperty.PLAYER_COUNT]: 1,
        [GameProperty.MAX_PLAYERS]: 4,
        [GameProperty.IS_OPEN]: true,
      },
      { [GameProperty.REMOVED]: true },
      {
        map: 'dust',
        [GameProperty.PLAYER_COUNT]: 2,
        [GameProperty.MAX_PLAYERS]: 4,
        [GameProperty.IS_OPEN]: true,
      },
      { [GameProperty.REMOVED]: true },
      ErrorCode.OK,
    ])

    await Promise.all([watcher.quit(), creator.quit()])
  })

  test('creates and joins games by name with the errors Photon gives', async (): Promise<void> => {
    const { port, games } = await stage()
    const host = await enter(port, 'host')
    const guest = await enter(port, 'guest')

    /**
     * A join by name
     * @param client who's joining
     * @param name which game
     * @param mode one of the join modes
     */
    const join = (
      client: Lobbyist,
      name: string,
      mode: number = JoinMode.DEFAULT,
    ): Promise<JoinGameResponse> =>
      client.ask<JoinGameResponse>(
        JoinGameRequest.master(name, mode),
        JoinGameResponse,
      )

    const unnamed = await host.ask<CreateGameResponse>(
      CreateGameRequest.master(null),
      CreateGameResponse,
    )
    const created = await host.ask<CreateGameResponse>(
      CreateGameRequest.master('duel'),
      CreateGameResponse,
    )
    const twice = await guest.ask<CreateGameResponse>(
      CreateGameRequest.master('duel'),
      CreateGameResponse,
    )
    const missing = await join(guest, 'nowhere')

    guest.send(JoinGameRequest.master('duel'))
    const held = guest.unread
    games.report('duel', { newUsers: ['host'], maxPlayers: 2 })
    const late = await guest.next<JoinGameResponse>(JoinGameResponse)

    const stranger = await enter(port, 'stranger')
    const full = await join(stranger, 'duel')

    games.report('duel', {
      newUsers: ['guest'],
      actorCount: 2,
      maxPlayers: 4,
      isOpen: false,
      isVisible: false,
    })
    const closed = await join(stranger, 'duel')
    const rejoined = await join(stranger, 'duel', JoinMode.REJOIN_ONLY)
    const made = await join(stranger, 'fresh', JoinMode.CREATE_IF_NOT_EXISTS)

    expect<unknown[]>([
      [unnamed.returnCode, unnamed.roomName?.length, unnamed.address],
      [created.returnCode, created.roomName, created.address],
      outcome(twice),
      outcome(missing),
      held,
      [late.returnCode, late.address, late.nodeId],
      outcome(full),
      outcome(closed),
      [rejoined.returnCode, rejoined.address],
      [made.returnCode, made.address],
    ]).toEqual([
      [ErrorCode.OK, 36, ADDRESS],
      [ErrorCode.OK, 'duel', ADDRESS],
      [ErrorCode.GAME_ID_ALREADY_EXISTS, ErrorMessage.GAME_ALREADY_EXISTS],
      [ErrorCode.GAME_DOES_NOT_EXIST, ErrorMessage.GAME_ID_DOES_NOT_EXIST],
      0,
      [ErrorCode.OK, ADDRESS, 0],
      [ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL],
      [ErrorCode.GAME_CLOSED, ErrorMessage.GAME_CLOSED],
      [ErrorCode.OK, ADDRESS],
      [ErrorCode.OK, ADDRESS],
    ])

    await Promise.all([host.quit(), guest.quit(), stranger.quit()])
  })

  test('matches random joins by state, typed properties and mode, and creates on request', async (): Promise<void> => {
    const { port, games } = await stage({
      /**
       * Hangs up on a flooding client almost at once
       */
      disconnectDelay: 5,
    })
    const host = await enter(port, 'host')
    const seeker = await enter(port, 'seeker')

    /**
     * A random join
     * @param request what the seeker asks for
     */
    const seek = (
      request: JoinRandomGameRequest,
    ): Promise<JoinRandomGameResponse> =>
      seeker.ask<JoinRandomGameResponse>(request, JoinRandomGameResponse)

    for (const name of ['one', 'two', 'three']) {
      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name),
        CreateGameResponse,
      )
    }

    const unreported = await seek(JoinRandomGameRequest.of())
    games.report('one', { maxPlayers: 4, isVisible: false })
    const invisible = await seek(JoinRandomGameRequest.of())
    games.report('two', { maxPlayers: 4 }, { level: PhotonValue.int(3) })
    games.report('three', { maxPlayers: 4 }, { level: PhotonValue.byte(3) })

    const filled = await seek(JoinRandomGameRequest.of())
    const typed = await seek(
      JoinRandomGameRequest.of(table({ level: PhotonValue.byte(3) })),
    )
    const serial = await seek(
      JoinRandomGameRequest.of(null, MatchmakingMode.SERIAL_MATCHING),
    )
    const unmatched = await seek(
      JoinRandomGameRequest.of(table({ level: PhotonValue.int(9) })),
    )

    const builder = await enter(port, 'builder')
    const built = await builder.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.orCreate(
        'four',
        table({ level: PhotonValue.int(9) }),
      ),
      JoinRandomGameResponse,
    )
    const more = [
      await seek(JoinRandomGameRequest.of()),
      await seek(JoinRandomGameRequest.of()),
    ]
    const flooded = await seek(JoinRandomGameRequest.of())
    await seeker.gone

    expect<unknown[]>([
      outcome(unreported),
      outcome(invisible),
      [filled.returnCode, filled.roomName, filled.address, filled.nodeId],
      typed.roomName,
      serial.roomName,
      outcome(unmatched),
      [built.returnCode, built.roomName, built.address],
      more.map<number>(
        (reply: JoinRandomGameResponse): number => reply.returnCode,
      ),
      outcome(flooded),
    ]).toEqual([
      [ErrorCode.NO_RANDOM_MATCH_FOUND, 'No match found'],
      [ErrorCode.NO_RANDOM_MATCH_FOUND, 'No match found'],
      [ErrorCode.OK, 'two', ADDRESS, 0],
      'three',
      'two',
      [ErrorCode.NO_RANDOM_MATCH_FOUND, 'No match found'],
      [ErrorCode.OK, 'four', ADDRESS],
      [ErrorCode.OK, ErrorCode.OK],
      [
        ErrorCode.OPERATION_DENIED,
        ErrorMessage.OPERATION_NOT_ALLOWED_ON_JOIN_STAGE,
      ],
    ])

    await Promise.all([host.quit(), builder.quit()])
  })

  test('reserves seats for expected users and refuses what does not fit', async (): Promise<void> => {
    const { port, games } = await stage()
    const host = await enter(port, 'host')
    const friend = await enter(port, 'friend')
    const stranger = await enter(port, 'stranger')

    /**
     * A create with a player limit and reserved users
     * @param name name of the game
     * @param users who to keep seats for
     */
    const create = (
      name: string,
      users: readonly string[],
    ): Promise<CreateGameResponse> =>
      host.ask<CreateGameResponse>(
        CreateGameRequest.of(
          name,
          null,
          users,
          null,
          null,
          false,
          RoomOptions.of(
            PhotonHashtable.of().set(
              PhotonValue.byte(GameProperty.MAX_PLAYERS),
              PhotonValue.byte(2),
            ),
          ),
        ),
        CreateGameResponse,
      )

    const crowded = await create('crowded', ['friend', 'other'])
    const nameless = await create('nameless', [''])
    const reserved = await create('reserved', ['friend'])
    games.report('reserved', {
      newUsers: ['host'],
      maxPlayers: 2,
      expectedUsers: ['friend'],
    })

    const shut = await stranger.ask<JoinGameResponse>(
      JoinGameRequest.master('reserved'),
      JoinGameResponse,
    )
    const expected = await friend.ask<JoinGameResponse>(
      JoinGameRequest.master('reserved'),
      JoinGameResponse,
    )
    const greedy = await friend.ask<JoinGameResponse>(
      JoinGameRequest.master('reserved', JoinMode.DEFAULT, null, ['more']),
      JoinGameResponse,
    )

    expect<unknown[]>([
      outcome(crowded),
      outcome(nameless),
      reserved.returnCode,
      outcome(shut),
      expected.returnCode,
      outcome(greedy),
    ]).toEqual([
      [
        ErrorCode.OPERATION_INVALID,
        'Reserved slots count is bigger then max player value',
      ],
      [ErrorCode.OPERATION_INVALID, ErrorMessage.SLOT_CAN_NOT_HAVE_EMPTY_NAME],
      ErrorCode.OK,
      [ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL],
      ErrorCode.OK,
      [
        ErrorCode.SLOT_ERROR,
        'MaxPlayer value is not big enough to reserve players slots',
      ],
    ])

    await Promise.all([host.quit(), friend.quit(), stranger.quit()])
  })

  test('finds games of a SQL lobby by filter', async (): Promise<void> => {
    const { port, games } = await stage()
    const host = await enter(port, 'host')
    const seeker = await enter(port, 'seeker')
    const lobby = Lobby.of('ranked', LobbyType.SQL)
    const columns: readonly (PhotonValue | null)[] = [
      null,
      PhotonValue.int(10),
      PhotonValue.string('Map1'),
    ]

    for (const [index, value] of columns.entries()) {
      const name = `sql-${String(index)}`

      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name, lobby),
        CreateGameResponse,
      )
      games.report(name, {}, value === null ? {} : { C0: value })
    }

    /**
     * Names of the games a filter lists
     * @param filter what games have to pass
     */
    const list = async (filter: string): Promise<unknown> => {
      const reply = await seeker.ask<GetGameListResponse>(
        GetGameListRequest.of(lobby, filter),
        GetGameListResponse,
      )

      return reply.succeeded
        ? [...(reply.games?.entries() ?? [])].map<unknown>(
            ([key]: readonly [PhotonValue, PhotonValue]): unknown => key.data,
          )
        : [reply.returnCode, reply.debugMessage]
    }

    const silent = await seeker.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(lobby),
      JoinLobbyResponse,
    )
    const lists = [
      await list('C0 = 10'),
      await list('C0 > 10'),
      await list("C0 = 'Map1' OR C0 < 20"),
      await list('C0 = 1'),
      await list('C0 > 0 JOIN'),
      await list('GRTF'),
      await list('C0 IS NOT NULL ORDER BY C0 DESC'),
      await list('1 GROUP BY C0 IS NULL HAVING count(*) > 1'),
      await list('C0 = 10; DROP TABLE Game'),
      await list('C0 = 10 LIMIT 1'),
      await list('C0 = 10 UNION SELECT 5'),
    ]

    const wrongLobby = await seeker.ask<GetGameListResponse>(
      GetGameListRequest.of(Lobby.of('ranked', LobbyType.DEFAULT), 'C0 = 10'),
      GetGameListResponse,
    )
    const matched = await seeker.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        null,
        MatchmakingMode.FILL_ROOM,
        lobby,
        'C0 < 5;C0 > 10',
      ),
      JoinRandomGameResponse,
    )
    const sorted = await seeker.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        null,
        MatchmakingMode.FILL_ROOM,
        lobby,
        'C0 IS NOT NULL ORDER BY C0 DESC',
      ),
      JoinRandomGameResponse,
    )
    const limited = await seeker.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        null,
        MatchmakingMode.FILL_ROOM,
        lobby,
        'C0 = 10 LIMIT 1',
      ),
      JoinRandomGameResponse,
    )
    const many = await seeker.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        null,
        MatchmakingMode.FILL_ROOM,
        lobby,
        'C0<5;C0<10;C0<20;C0<50',
      ),
      JoinRandomGameResponse,
    )

    expect<unknown[]>([
      silent.returnCode,
      seeker.unread,
      lists,
      outcome(wrongLobby),
      matched.roomName,
      sorted.roomName,
      outcome(limited),
      outcome(many),
    ]).toEqual([
      ErrorCode.OK,
      0,
      [
        ['sql-1'],
        ['sql-2'],
        ['sql-1', 'sql-2'],
        [],
        [
          ErrorCode.OPERATION_INVALID,
          'SQL logic error\r\nnear "JOIN": syntax error',
        ],
        [
          ErrorCode.OPERATION_INVALID,
          'SQL logic error\r\nno such column: GRTF',
        ],
        ['sql-2', 'sql-1'],
        ['sql-1'],
        ['sql-1'],
        [
          ErrorCode.OPERATION_INVALID,
          'SQL logic error\r\nnear "LIMIT": syntax error',
        ],
        [ErrorCode.INTERNAL_SERVER_ERROR, 'Specified cast is not valid.'],
      ],
      [ErrorCode.OPERATION_INVALID, 'Invalid lobby type 0'],
      'sql-2',
      'sql-2',
      [
        ErrorCode.OPERATION_INVALID,
        'SQL logic error\r\nnear "LIMIT": syntax error',
      ],
      [ErrorCode.OPERATION_INVALID, 'Max queries allowed: 3'],
    ])

    await Promise.all([host.quit(), seeker.quit()])
  })

  test('cuts a SQL game list unless a second statement swallows the limit', async (): Promise<void> => {
    const { port, games } = await stage({
      /**
       * One game a list
       */
      limitSqlFilterResults: 1,
    })
    const host = await enter(port, 'host')
    const lobby = Lobby.of('ranked', LobbyType.SQL)

    for (const name of ['first', 'second']) {
      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name, lobby),
        CreateGameResponse,
      )
      games.report(name, {}, { C0: PhotonValue.int(1) })
    }

    /**
     * How many games a filter lists
     * @param filter what games have to pass
     */
    const count = async (filter: string): Promise<number> =>
      (
        await host.ask<GetGameListResponse>(
          GetGameListRequest.of(lobby, filter),
          GetGameListResponse,
        )
      ).games?.size ?? -1

    expect<number[]>([
      await count('C0 = 1'),
      await count('C0 = 1; DROP TABLE Game'),
      await count('C0 = 1 -- all of them'),
    ]).toEqual([1, 2, 2])

    await host.quit()
  })

  test('cuts off a SQL filter that outlives its budget and keeps listing games', async (): Promise<void> => {
    const { port, games } = await stage({
      /**
       * A quarter of a second for each filter
       */
      limitSqlFilterTime: 250,
    })
    const host = await enter(port, 'host')
    const lobby = Lobby.of('ranked', LobbyType.SQL)

    for (const name of ['first', 'second']) {
      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name, lobby),
        CreateGameResponse,
      )
      games.report(name, {}, { C0: PhotonValue.int(1) })
    }

    /**
     * Names of the games a filter lists, or the refusal
     * @param filter what games have to pass
     */
    const list = async (filter: string): Promise<unknown> => {
      const reply = await host.ask<GetGameListResponse>(
        GetGameListRequest.of(lobby, filter),
        GetGameListResponse,
      )

      return reply.succeeded
        ? [...(reply.games?.entries() ?? [])].map<unknown>(
            ([key]: readonly [PhotonValue, PhotonValue]): unknown => key.data,
          )
        : [reply.returnCode, reply.debugMessage]
    }

    expect<unknown[]>([
      await list('C0 = 1'),
      await list(
        '(WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n)',
      ),
      await list('C0 = 1'),
    ]).toEqual([
      ['first', 'second'],
      [ErrorCode.OPERATION_INVALID, 'interrupted\r\ninterrupted'],
      ['first', 'second'],
    ])

    await host.quit()
  })

  test('counts players and games for application and lobby statistics', async (): Promise<void> => {
    const { port, games } = await stage({
      /**
       * Publishes application statistics every few ms
       */
      appStatsPublishInterval: 5,
    })
    const first = await Lobbyist.connect(port, ServerRole.MASTER)
    const greeting = await first.next<AppStatsEvent>(AppStatsEvent)

    const subscribed = await first.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token('first'), true),
      AuthenticateResponse,
    )
    const initial = await first.next<LobbyStatsEvent>(LobbyStatsEvent)

    await first.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(Lobby.of('side', LobbyType.ASYNC_RANDOM)),
      JoinLobbyResponse,
    )
    await first.ask<CreateGameResponse>(
      CreateGameRequest.master('counted'),
      CreateGameResponse,
    )
    games.report('counted', { newUsers: ['first'] })

    let counted = await first.next<AppStatsEvent>(AppStatsEvent)
    while (counted.gameCount === 0) {
      counted = await first.next<AppStatsEvent>(AppStatsEvent)
    }

    const all = await first.ask<GetLobbyStatsResponse>(
      GetLobbyStatsRequest.of(),
      GetLobbyStatsResponse,
    )
    const some = await first.ask<GetLobbyStatsResponse>(
      GetLobbyStatsRequest.of(['side', 'nowhere'], Uint8Array.of(3, 0)),
      GetLobbyStatsResponse,
    )
    const untyped = await first.ask<GetLobbyStatsResponse>(
      GetLobbyStatsRequest.of(['side']),
      GetLobbyStatsResponse,
    )

    first.send(ServerSettingsRequest.of(true))
    const again = await first.next<LobbyStatsEvent>(LobbyStatsEvent)

    expect<unknown[]>([
      [greeting.masterPeerCount, greeting.peerCount, greeting.gameCount],
      subscribed.returnCode,
      initial.stats,
      [counted.masterPeerCount, counted.peerCount, counted.gameCount],
      all.stats,
      some.returnCode,
      [untyped.returnCode, untyped.debugMessage],
      again.stats,
    ]).toEqual([
      [1, 0, 0],
      ErrorCode.OK,
      [LobbyStat.of('', LobbyType.DEFAULT, 0, 0)],
      [1, 1, 1],
      [
        LobbyStat.of('', LobbyType.DEFAULT, 0, 0),
        LobbyStat.of('side', LobbyType.ASYNC_RANDOM, 2, 1),
      ],
      ErrorCode.OK,
      [ErrorCode.OPERATION_INVALID, ErrorMessage.LOBBY_TYPES_NOT_SET],
      all.stats,
    ])

    await first.quit()
  })

  test('tells who is online and in which game', async (): Promise<void> => {
    const { port, games } = await stage()
    const seeker = await enter(port, 'seeker')
    const idle = await enter(port, 'idle')
    const player = await enter(port, 'player')

    /**
     * Looks three friends up
     * @param options bits that narrow which rooms are reported
     */
    const find = (
      options: number | null = null,
    ): Promise<FindFriendsResponse> =>
      seeker.ask<FindFriendsResponse>(
        FindFriendsRequest.of(['idle', 'player', 'nobody'], options),
        FindFriendsResponse,
      )

    await player.ask<CreateGameResponse>(
      CreateGameRequest.master('den'),
      CreateGameResponse,
    )
    const early = await find()
    const strict = await find(FindFriendsOption.CREATED_ON_GAME_SERVER)

    games.report('den', { newUsers: ['player'] })
    await player.quit()
    await player.gone
    const playing = await find(FindFriendsOption.CREATED_ON_GAME_SERVER)

    games.report('den', { removedUsers: ['player'], actorCount: 0 })
    const left = await find()

    expect<unknown[]>([
      [early.online, early.rooms],
      strict.rooms,
      [playing.online, playing.rooms],
      [left.online, left.rooms],
    ]).toEqual([
      [
        [true, true, false],
        ['', 'den', ''],
      ],
      ['', '', ''],
      [
        [true, true, false],
        ['', 'den', ''],
      ],
      [
        [true, false, false],
        ['', '', ''],
      ],
    ])

    await Promise.all([seeker.quit(), idle.quit()])
  })

  test('gives up a seat nobody took and removes the empty game', async (): Promise<void> => {
    let now = 1_000_000
    const { port } = await stage({
      /**
       * A clock the test moves by hand
       */
      clock: (): number => now,
      /**
       * Looks for stale seats every few ms
       */
      joinTimeoutCheckInterval: 5,
    })
    const host = await enter(port, 'host')
    const guest = await enter(port, 'guest')

    await host.ask<CreateGameResponse>(
      CreateGameRequest.master('ghost'),
      CreateGameResponse,
    )
    guest.send(JoinGameRequest.master('ghost'))

    now += 16_000
    const dropped = await guest.next<JoinGameResponse>(JoinGameResponse)
    const recreated = await host.ask<CreateGameResponse>(
      CreateGameRequest.master('ghost'),
      CreateGameResponse,
    )

    expect<unknown[]>([outcome(dropped), recreated.returnCode]).toEqual([
      [ErrorCode.GAME_DOES_NOT_EXIST, ErrorMessage.GAME_ID_DOES_NOT_EXIST],
      ErrorCode.OK,
    ])

    await Promise.all([host.quit(), guest.quit()])
  })

  test('keeps the games of a Game Server that comes back and drops what it lost', async (): Promise<void> => {
    const { port, games, master } = await stage({
      /**
       * Forgets a lost Game Server almost at once
       */
      contextTtl: 5,
    })
    const watcher = await enter(port, 'watcher')
    const host = await enter(port, 'host')

    await watcher.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(),
      JoinLobbyResponse,
    )
    for (const name of ['kept', 'lost']) {
      await host.ask<CreateGameResponse>(
        CreateGameRequest.master(name),
        CreateGameResponse,
      )
      games.report(name, { newUsers: ['host'] })
    }

    await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)

    master.feed.unregister(games.info.id)
    const away = await host.ask<CreateGameResponse>(
      CreateGameRequest.master('homeless'),
      CreateGameResponse,
    )
    games.register()
    games.report('kept', { reinitialize: true })
    master.feed.replicated(games.info.id)
    const replicated =
      await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)

    master.feed.unregister(games.info.id)
    const abandoned =
      await watcher.next<GameListUpdateEvent>(GameListUpdateEvent)

    expect<unknown[]>([
      outcome(away),
      [listed(replicated, 'kept'), listed(replicated, 'lost')],
      listed(abandoned, 'kept'),
    ]).toEqual([
      [ErrorCode.SERVER_FULL, ErrorMessage.FAILED_TO_GET_SERVER_INSTANCE],
      [null, { [GameProperty.REMOVED]: true }],
      { [GameProperty.REMOVED]: true },
    ])

    await Promise.all([watcher.quit(), host.quit()])
  })
})
