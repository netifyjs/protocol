import { afterAll, describe, expect, test } from 'bun:test'

import {
  ActorProperty,
  AuthenticateRequest,
  ByteKeys,
  CacheSliceChangedEvent,
  ChangeGroupsRequest,
  CreateGameRequest,
  CreateGameResponse,
  CustomEvent,
  ErrorCode,
  ErrorMessage,
  EventCaching,
  GameProperty,
  GetPropertiesRequest,
  GetPropertiesResponse,
  Instantiation,
  JoinEvent,
  JoinGameRequest,
  JoinGameResponse,
  JoinMode,
  LeaveEvent,
  LeaveRequest,
  LeaveResponse,
  Lobby,
  type PacketAdapter,
  PropertiesChangedEvent,
  PunEvent,
  RaiseEventRequest,
  RaiseEventResponse,
  ReceiverGroup,
  RoomOptionFlag,
  RoomOptions,
  SetPropertiesRequest,
  SetPropertiesResponse,
  Travel,
} from '../../../src/photon/balancing/index.ts'
import {
  Kind,
  PhotonHashtable,
  PhotonValue,
} from '../../../src/photon/binary/index.ts'
import { EncryptionData } from '../../../src/photon/crypto/index.ts'
import type { GameUpdate } from '../../../src/photon/registry/index.ts'
import {
  Arcade,
  founding,
  seat,
  single,
  verdict,
} from '../../fixtures/arcade/index.ts'

const arcade = Arcade.open({
  /**
   * Fixed for the reports
   */
  id: 'game-1',
  /**
   * Ten clients fill the server
   */
  peerCapacity: 10,
  /**
   * Small enough to pass in a test
   */
  eventCacheLimit: 3,
})
const { clock, feed, game } = arcade

afterAll(async (): Promise<void> => {
  await arcade.close()
})

describe('Photon Game Server', (): void => {
  test('creates a room, lets a second player in and refuses the rest', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const properties = ByteKeys.table([
      [GameProperty.MAX_PLAYERS, PhotonValue.byte(2)],
      [
        GameProperty.PROPS_LISTED_IN_LOBBY,
        PhotonValue.objects([PhotonValue.string('map')]),
      ],
    ]).set(PhotonValue.string('map'), PhotonValue.string('dunes'))

    const created = await ann.ask(
      CreateGameRequest.of(
        'duo',
        Lobby.of('arena'),
        null,
        null,
        ByteKeys.table([
          [ActorProperty.PLAYER_NAME, PhotonValue.string('Ann')],
        ]),
        true,
        RoomOptions.flagged(
          properties,
          RoomOptionFlag.CHECK_USER_ON_JOIN | RoomOptionFlag.PUBLISH_USER_ID,
        ),
      ),
    )
    const own = await ann.next()
    const joined = await bob.ask(
      JoinGameRequest.of(
        'duo',
        JoinMode.DEFAULT,
        null,
        null,
        null,
        ByteKeys.table([
          [ActorProperty.PLAYER_NAME, PhotonValue.string('Bob')],
        ]),
        true,
      ),
    )
    const arrivals = [await ann.next(), await bob.next()]
    const entry = created instanceof CreateGameResponse ? created.entry : null
    const master = entry?.gameProperties?.get(
      PhotonValue.byte(GameProperty.MASTER_CLIENT_ID),
    )
    const bobs = ByteKeys.table([
      [ActorProperty.PLAYER_NAME, PhotonValue.string('Bob')],
      [ActorProperty.USER_ID, PhotonValue.string('bob')],
    ])

    expect<unknown[]>([
      entry?.actorNumber,
      entry?.actors,
      entry?.flags,
      entry?.playerProperties,
      master?.kind,
      master?.data,
      entry?.gameProperties?.get(PhotonValue.string('map'))?.data,
    ]).toEqual([1, [1], 9, null, Kind.INT, 1, 'dunes'])
    expect<PacketAdapter>(own).toEqual(
      JoinEvent.of(
        1,
        [1],
        ByteKeys.table([
          [ActorProperty.PLAYER_NAME, PhotonValue.string('Ann')],
          [ActorProperty.USER_ID, PhotonValue.string('ann')],
        ]),
      ),
    )
    expect<unknown[]>(
      joined instanceof JoinGameResponse
        ? [
            joined.entry?.actorNumber,
            joined.entry?.actors,
            joined.entry?.playerProperties,
          ]
        : [],
    ).toEqual([
      2,
      [1, 2],
      PhotonHashtable.of().set(
        PhotonValue.int(1),
        PhotonValue.hashtable(
          ByteKeys.table([
            [ActorProperty.PLAYER_NAME, PhotonValue.string('Ann')],
            [ActorProperty.USER_ID, PhotonValue.string('ann')],
          ]),
        ),
      ),
    ])
    expect<PacketAdapter[]>(arrivals).toEqual([
      JoinEvent.of(2, [1, 2], bobs),
      JoinEvent.of(2, [1, 2], bobs),
    ])

    const cat = await arcade.dial('cat')
    const dan = await arcade.dial('dan')
    const twin = await arcade.dial('ann')
    const missing = await cat.ask(JoinGameRequest.of('nowhere'))
    const taken = await cat.ask(founding('duo'))
    const full = await cat.ask(JoinGameRequest.of('duo'))
    const late = await cat.ask(JoinGameRequest.of('duo'))
    const again = await bob.ask(JoinGameRequest.of('duo'))
    const doubled = await twin.ask(
      JoinGameRequest.of('duo', JoinMode.CREATE_IF_NOT_EXISTS),
    )

    await ann.send(
      SetPropertiesRequest.room(
        ByteKeys.table([[GameProperty.IS_OPEN, PhotonValue.bool(false)]]),
      ),
    )
    await ann.next()
    const shut = await dan.ask(JoinGameRequest.of('duo'))

    expect<[number, string | null][]>(
      [missing, taken, full, late, again, doubled, shut].map<
        [number, string | null]
      >(verdict),
    ).toEqual([
      [ErrorCode.GAME_DOES_NOT_EXIST, ErrorMessage.GAME_ID_DOES_NOT_EXIST],
      [ErrorCode.GAME_ID_ALREADY_EXISTS, ErrorMessage.GAME_ALREADY_EXISTS],
      [ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL],
      [
        ErrorCode.OPERATION_DENIED,
        ErrorMessage.OPERATION_NOT_ALLOWED_ON_JOIN_STAGE,
      ],
      [
        ErrorCode.OPERATION_DENIED,
        ErrorMessage.OPERATION_NOT_ALLOWED_ON_JOIN_STAGE,
      ],
      [ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL],
      [ErrorCode.GAME_CLOSED, ErrorMessage.GAME_CLOSED],
    ])
    expect<string[]>(feed.removed).toContain('nowhere')
    expect<unknown[][]>(
      feed
        .about('duo')
        .map<unknown[]>((update: GameUpdate): unknown[] => [
          update.reinitialize,
          update.actorCount,
          update.newUsers,
          update.failedToAdd,
          update.maxPlayers,
          update.isOpen,
          update.lobby,
          update.checkUserIdOnJoin,
          update.propertyFilter !== null,
          update.properties !== null,
        ]),
    ).toEqual([
      [true, 1, ['ann'], [], 2, true, 'arena', true, true, true],
      [false, 2, ['bob'], [], null, null, 'arena', null, false, false],
      [false, 2, [], ['cat'], null, null, 'arena', null, false, false],
      [false, 2, [], ['ann'], null, null, 'arena', null, false, false],
      [false, 2, [], [], null, false, 'arena', null, false, false],
      [false, 2, [], ['dan'], null, null, 'arena', null, false, false],
    ])
    expect<unknown[]>([
      feed.servers[0]?.id,
      feed.servers[0]?.addresses[1]?.ipv4,
      feed.loads.at(-1)?.peerCount,
      feed.loads.at(-1)?.loadLevel,
    ]).toEqual(['game-1', '127.0.0.1:4531', 5, 5])
  })

  test('sends events to others, everyone, the master client, chosen actors and groups', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const cat = await arcade.dial('cat')
    const word = PhotonValue.string('hi')

    await seat(founding('trio'), ann, bob, cat)

    await ann.send(RaiseEventRequest.of(1, word))
    const others = [await bob.next(), await cat.next(), await ann.idle()]

    await ann.send(
      RaiseEventRequest.of(
        2,
        word,
        EventCaching.DO_NOT_CACHE,
        ReceiverGroup.ALL,
      ),
    )
    const everyone = [await ann.next(), await bob.next(), await cat.next()]

    await cat.send(
      RaiseEventRequest.of(
        3,
        null,
        EventCaching.DO_NOT_CACHE,
        ReceiverGroup.MASTER_CLIENT,
      ),
    )
    await bob.send(RaiseEventRequest.toActors(4, word, [3, 9]))
    const aimed = [await ann.next(), await cat.next(), await bob.idle()]

    await cat.send(ChangeGroupsRequest.of(null, Uint8Array.of(5)))
    await cat.idle()
    await ann.send(RaiseEventRequest.toGroup(5, word, 5))
    await cat.send(RaiseEventRequest.toGroup(6, word, 5))
    const grouped = [await cat.next(), await ann.idle(), await bob.idle()]

    const refused = [
      await ann.ask(
        RaiseEventRequest.of(7, null, EventCaching.DO_NOT_CACHE, 9),
      ),
      await ann.ask(RaiseEventRequest.of(241)),
    ]

    expect<unknown[]>(others).toEqual([
      CustomEvent.of(1, 1, word),
      CustomEvent.of(1, 1, word),
      true,
    ])
    expect<PacketAdapter[]>(everyone).toEqual([
      CustomEvent.of(2, 1, word),
      CustomEvent.of(2, 1, word),
      CustomEvent.of(2, 1, word),
    ])
    expect<unknown[]>(aimed).toEqual([
      CustomEvent.of(3, 3),
      CustomEvent.of(4, 2, word),
      true,
    ])
    expect<unknown[]>(grouped).toEqual([CustomEvent.of(5, 1, word), true, true])
    expect<[number, string | null][]>(
      refused.map<[number, string | null]>(verdict),
    ).toEqual([
      [ErrorCode.OPERATION_INVALID, 'Invalid ReceiverGroup 9'],
      [
        ErrorCode.OPERATION_INVALID,
        'Raising of photon events (higher than 240) is not allowed',
      ],
    ])
  })

  test('keeps an event reliable or unreliable on its channel over UDP', async (): Promise<void> => {
    const ann = await arcade.beam('ann')
    const bob = await arcade.beam('bob')

    await seat(founding('wire'), ann, bob)

    await ann.send(
      RaiseEventRequest.of(1, PhotonValue.int(7)).via(Travel.unreliable(1)),
    )
    const loose = await bob.next()
    await ann.send(
      RaiseEventRequest.of(2, PhotonValue.int(8)).via(Travel.reliable(1)),
    )
    const firm = await bob.next()

    expect<PacketAdapter[]>([loose, firm]).toEqual([
      CustomEvent.of(1, 1, PhotonValue.int(7)).via(Travel.unreliable(1)),
      CustomEvent.of(2, 1, PhotonValue.int(8)).via(Travel.reliable(1)),
    ])
  })

  test('replays what each cache option kept to a late joiner', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const one = PhotonValue.int(1)

    /**
     * Raises an event to nobody else with a cache option
     * @param code event code
     * @param data content, or null
     * @param caching what the cache does with it
     * @param slice cache slice the option names, or null
     */
    const cached = (
      code: number,
      data: PhotonValue | null,
      caching: number,
      slice: number | null = null,
    ): Promise<void> =>
      ann.send(
        RaiseEventRequest.of(
          code,
          data,
          caching,
          ReceiverGroup.OTHERS,
          null,
          0,
          null,
          slice,
        ),
      )

    await seat(founding('attic'), ann)

    await cached(
      1,
      PhotonValue.hashtable(single('a', one).set(PhotonValue.string('b'), one)),
      EventCaching.MERGE_CACHE,
    )
    await cached(
      1,
      PhotonValue.hashtable(
        single('a', PhotonValue.null()).set(
          PhotonValue.string('c'),
          PhotonValue.int(3),
        ),
      ),
      EventCaching.MERGE_CACHE,
    )
    await cached(2, PhotonValue.hashtable(single('x', one)), 2)
    await cached(
      2,
      PhotonValue.hashtable(single('y', one)),
      EventCaching.REPLACE_CACHE,
    )
    await cached(3, PhotonValue.hashtable(single('z', one)), 1)
    await cached(3, null, EventCaching.REMOVE_CACHE)
    await cached(4, PhotonValue.string('kept'), EventCaching.ADD_TO_ROOM_CACHE)
    await cached(5, null, EventCaching.ADD_TO_ROOM_CACHE_GLOBAL)
    await cached(6, PhotonValue.string('gone'), EventCaching.ADD_TO_ROOM_CACHE)

    const removed = await ann.ask(RaiseEventRequest.removal(6))
    await cached(0, null, EventCaching.SLICE_INCREASE_INDEX)
    const moved = await ann.next()
    await cached(7, one, EventCaching.ADD_TO_ROOM_CACHE)
    const stuck = [
      await ann.ask(RaiseEventRequest.cache(EventCaching.SLICE_PURGE_INDEX, 1)),
      await ann.ask(RaiseEventRequest.cache(EventCaching.SLICE_SET_INDEX)),
      await ann.ask(RaiseEventRequest.of(8, one, EventCaching.MERGE_CACHE)),
    ]

    await bob.send(JoinGameRequest.of('attic'))
    const replay = (await bob.take(8)).slice(2)

    expect<PacketAdapter[]>([removed, moved]).toEqual([
      RaiseEventResponse.success(),
      CacheSliceChangedEvent.of(1, 1),
    ])
    expect<[number, string | null][]>(
      stuck.map<[number, string | null]>(verdict),
    ).toEqual([
      [ErrorCode.OPERATION_INVALID, 'Purging of current slice=1 not allowed.'],
      [
        ErrorCode.OPERATION_INVALID,
        'SliceSetIndex: Missing paramter CacheSliceIndex.',
      ],
      [
        ErrorCode.OPERATION_INVALID,
        "Cache operation 'MergeCache' requires a Hashtable as event data.",
      ],
    ])
    expect<PacketAdapter[]>(replay).toEqual([
      CustomEvent.of(
        1,
        1,
        PhotonValue.hashtable(
          single('b', one).set(PhotonValue.string('c'), PhotonValue.int(3)),
        ),
      ),
      CustomEvent.of(2, 1, PhotonValue.hashtable(single('y', one))),
      CustomEvent.of(4, 1, PhotonValue.string('kept')),
      CustomEvent.of(5, 0),
      CacheSliceChangedEvent.of(1, 0),
      CustomEvent.of(7, 1, one),
    ])
    expect<boolean>(await bob.idle()).toBe(true)

    await ann.next()
    await cached(9, one, EventCaching.ADD_TO_ROOM_CACHE)
    const overflow = await ann.take(2)
    const blocked = await (
      await arcade.dial('cat')
    ).ask(JoinGameRequest.of('attic'))

    expect<unknown[]>([
      overflow[0],
      overflow[1]?.constructor.name,
      verdict(blocked),
    ]).toEqual([
      PropertiesChangedEvent.of(
        0,
        0,
        ByteKeys.table([[GameProperty.IS_OPEN, PhotonValue.bool(false)]]),
      ),
      'ErrorInfoEvent',
      [ErrorCode.GAME_CLOSED, ErrorMessage.GAME_CLOSED_CACHE_DISCARDED],
    ])
  })

  test('swaps properties only when the expected values hold', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const score = (value: number): PhotonHashtable =>
      single('score', PhotonValue.int(value))

    await seat(founding('vault'), ann, bob)
    feed.about('vault')

    await ann.send(SetPropertiesRequest.of(score(1), 0, true))
    const plain = [await ann.next(), await bob.next(), await ann.idle()]

    await bob.send(SetPropertiesRequest.room(score(2), score(1)))
    const swapped = [await bob.next(), await bob.next(), await ann.next()]

    const stale = await ann.ask(SetPropertiesRequest.room(score(5), score(1)))
    const unheard = await bob.idle()
    const lead = ByteKeys.table([
      [GameProperty.MASTER_CLIENT_ID, PhotonValue.int(2)],
    ])
    await ann.send(SetPropertiesRequest.room(lead, PhotonHashtable.of()))
    await ann.next()
    const read = await ann.ask(GetPropertiesRequest.of(1))
    const held =
      read instanceof GetPropertiesResponse ? read.gameProperties : null

    expect<unknown[]>(plain).toEqual([
      SetPropertiesResponse.success(),
      PropertiesChangedEvent.of(1, 0, score(1)),
      true,
    ])
    expect<PacketAdapter[]>(swapped).toEqual([
      SetPropertiesResponse.success(),
      PropertiesChangedEvent.of(2, 0, score(2)),
      PropertiesChangedEvent.of(2, 0, score(2)),
    ])
    expect<unknown[]>([
      verdict(stale),
      unheard,
      held?.get(PhotonValue.string('score'))?.data,
      held?.get(PhotonValue.byte(GameProperty.MASTER_CLIENT_ID))?.data,
    ]).toEqual([
      [
        ErrorCode.OPERATION_INVALID,
        "CAS update failed: property='score' has value='2'",
      ],
      true,
      2,
      2,
    ])
    expect<boolean[]>(
      feed
        .about('vault')
        .map<boolean>(
          (update: GameUpdate): boolean => update.properties !== null,
        ),
    ).toEqual([true, true, true])
  })

  test('picks a new master client after a leave and hangs up on the leaver', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')

    await seat(founding('pair'), ann, bob)
    feed.about('pair')

    const left = await ann.ask(LeaveRequest.of())
    const told = await bob.next()
    clock.advance(3000)
    await ann.channel.closed

    game.replicate()

    expect<PacketAdapter[]>([left, told]).toEqual([
      LeaveResponse.success(),
      LeaveEvent.of(1, [2], false, 2),
    ])
    expect<unknown[][]>(
      feed
        .about('pair')
        .map<unknown[]>((update: GameUpdate): unknown[] => [
          update.actorCount,
          update.removedUsers,
          update.reinitialize,
          update.newUsers,
        ]),
    ).toEqual([
      [1, ['ann'], false, []],
      [1, [], true, ['bob']],
    ])
    expect<number>(feed.replications).toBe(1)
  })

  test('lets a client in on the token of its init request and refuses everyone without one', async (): Promise<void> => {
    const eve = await arcade.knock(
      arcade.ticket('eve', EncryptionData.payload()),
    )
    const welcome = await eve.next()
    const created = await eve.ask(founding('porch'))
    await eve.next()

    const sam = await arcade.knock()
    const early = await sam.ask(founding('porch'))
    const forged = await sam.ask(
      AuthenticateRequest.token(PhotonValue.string('forged')),
    )
    const twice = await eve.ask(AuthenticateRequest.token(arcade.ticket('eve')))

    expect<unknown[]>([
      verdict(welcome),
      created instanceof CreateGameResponse && created.succeeded,
      verdict(early),
      verdict(forged)[0],
      verdict(twice),
    ]).toEqual([
      [0, null],
      true,
      [ErrorCode.OPERATION_DENIED, ErrorMessage.NOT_AUTHORIZED],
      ErrorCode.INVALID_AUTHENTICATION,
      [ErrorCode.OPERATION_DENIED, ErrorMessage.ALREADY_AUTHENTICATED],
    ])
  })

  test('keeps a seat for a player who drops, takes them back, hands the seat to a second connection and gives up after the time to live', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const flags = RoomOptionFlag.CHECK_USER_ON_JOIN

    await seat(founding('lodge', flags, null, 5000, 1000), ann, bob)
    feed.about('lodge')

    await bob.channel.close()
    const away = await ann.next()

    const back = await arcade.dial('bob')
    const twin = await (
      await arcade.dial('ann')
    ).ask(JoinGameRequest.of('lodge'))
    const cold = await (
      await arcade.dial('bob')
    ).ask(JoinGameRequest.of('lodge'))
    const returned = await back.ask(
      JoinGameRequest.of('lodge', JoinMode.REJOIN_ONLY),
    )
    const seen = await ann.next()
    await back.next()

    const heir = await arcade.dial('bob')
    const taken = await heir.ask(
      JoinGameRequest.of(
        'lodge',
        JoinMode.REJOIN_ONLY,
        null,
        null,
        null,
        null,
        false,
        null,
        null,
        null,
        true,
      ),
    )
    await back.channel.closed
    const reseen = await ann.next()
    await heir.next()

    const resting = await heir.ask(LeaveRequest.of(true))
    const rested = await ann.next()
    clock.advance(5000)
    const expired = await ann.next()

    expect<unknown[]>([
      away,
      verdict(twin),
      verdict(cold),
      returned instanceof JoinGameResponse
        ? [returned.entry?.actorNumber, returned.entry?.actors]
        : null,
      seen,
      taken instanceof JoinGameResponse ? taken.entry?.actorNumber : null,
      reseen,
      resting,
      rested,
      expired,
    ]).toEqual([
      LeaveEvent.of(2, [1], true),
      [
        ErrorCode.JOIN_FAILED_FOUND_ACTIVE_JOINER,
        "Join failed: UserId 'ann' already joined the specified game (JoinMode=0).",
      ],
      [
        ErrorCode.JOIN_FAILED_FOUND_INACTIVE_JOINER,
        "Found inactive UserId 'bob', but not rejoining (JoinMode=0).",
      ],
      [2, [1, 2]],
      JoinEvent.of(2, [1, 2]),
      2,
      JoinEvent.of(2, [1, 2]),
      LeaveResponse.success(),
      LeaveEvent.of(2, [1], true),
      LeaveEvent.of(2, [1]),
    ])
    expect<unknown[][]>(
      feed
        .about('lodge')
        .map<unknown[]>((update: GameUpdate): unknown[] => [
          update.actorCount,
          update.inactiveCount,
          update.inactiveUsers,
          update.newUsers,
          update.failedToAdd,
          update.removedUsers,
        ]),
    ).toEqual([
      [1, 1, ['bob'], [], [], []],
      [1, 1, [], [], ['ann'], []],
      [1, 1, [], [], ['bob'], []],
      [2, 0, [], ['bob'], [], []],
      [2, 0, [], ['bob'], [], []],
      [1, 1, ['bob'], [], [], []],
      [1, 0, [], [], [], ['bob']],
    ])
  })

  test('removes an empty room once its time to live is over', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')

    await seat(founding('shed', 0, null, 0, 1000), ann)
    await ann.channel.close()
    await bob.idle()
    const before = feed.removed.includes('shed')

    clock.advance(1000)
    const gone = await bob.ask(JoinGameRequest.of('shed'))

    expect<unknown[]>([
      before,
      feed.removed.includes('shed'),
      verdict(gone),
    ]).toEqual([
      false,
      true,
      [ErrorCode.GAME_DOES_NOT_EXIST, ErrorMessage.GAME_ID_DOES_NOT_EXIST],
    ])
  })

  test('keeps seats for expected users', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const cat = await arcade.dial('cat')
    const limit = ByteKeys.table([
      [GameProperty.MAX_PLAYERS, PhotonValue.byte(2)],
    ])

    await ann.send(
      founding('table', RoomOptionFlag.CHECK_USER_ON_JOIN, limit, 0, 0, [
        'bob',
      ]),
    )
    const created = await ann.next()
    await ann.next()
    const crowded = await cat.ask(JoinGameRequest.of('table'))
    const invited = await bob.ask(JoinGameRequest.of('table'))
    const entry = created instanceof CreateGameResponse ? created.entry : null

    expect<unknown[]>([
      entry?.gameProperties?.get(PhotonValue.byte(GameProperty.EXPECTED_USERS))
        ?.data,
      verdict(crowded),
      invited instanceof JoinGameResponse ? invited.entry?.actorNumber : null,
      feed.about('table')[0]?.expectedUsers,
    ]).toEqual([
      ['bob'],
      [ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL],
      2,
      ['bob'],
    ])
  })

  test('puts a JSON WebSocket client and a binary client in one room', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const web = await arcade.browse('web')

    await seat(founding('mixed'), ann, web)

    await web.send(RaiseEventRequest.of(1, PhotonValue.string('from json')))
    const heard = await ann.next()
    await ann.send(RaiseEventRequest.of(2, PhotonValue.string('from binary')))
    const answered = await web.next()

    await web.send(
      SetPropertiesRequest.of(
        single('255', PhotonValue.int(4)).set(
          PhotonValue.string('mode'),
          PhotonValue.string('duel'),
        ),
        0,
        true,
      ),
    )
    await web.next()
    const changed = await ann.next()
    await ann.send(
      SetPropertiesRequest.of(
        single('mode', PhotonValue.string('race')),
        0,
        true,
      ),
    )
    const echoed = await web.next()

    expect<PacketAdapter[]>([heard, answered, changed, echoed]).toEqual([
      CustomEvent.of(1, 2, PhotonValue.string('from json')),
      CustomEvent.of(2, 1, PhotonValue.string('from binary')),
      PropertiesChangedEvent.of(
        2,
        0,
        ByteKeys.table([[GameProperty.MAX_PLAYERS, PhotonValue.byte(4)]]).set(
          PhotonValue.string('mode'),
          PhotonValue.string('duel'),
        ),
      ),
      PropertiesChangedEvent.of(
        1,
        0,
        single('mode', PhotonValue.string('race')),
      ),
    ])
  })

  test("drops a PUN object from the cache on destroy and a leaver's objects on clean-up", async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const cat = await arcade.dial('cat')
    const spawn = (id: number): RaiseEventRequest =>
      RaiseEventRequest.of(
        PunEvent.INSTANTIATION,
        Instantiation.of('Robot', id, 0).value(),
        EventCaching.ADD_TO_ROOM_CACHE,
      )

    await seat(founding('yard', RoomOptionFlag.DELETE_CACHE_ON_LEAVE), ann, bob)

    await ann.send(spawn(1001))
    await ann.send(spawn(1002))
    await bob.send(spawn(2001))
    await ann.take(1)
    await bob.take(2)
    await ann.send(
      RaiseEventRequest.removal(
        PunEvent.INSTANTIATION,
        Instantiation.filter(1001),
        [1],
      ),
    )
    await ann.next()

    await bob.send(LeaveRequest.of())
    await bob.next()
    await ann.next()

    await cat.send(JoinGameRequest.of('yard'))
    const replay = (await cat.take(3)).slice(2)

    expect<PacketAdapter[]>(replay).toEqual([
      CustomEvent.of(
        PunEvent.INSTANTIATION,
        1,
        Instantiation.of('Robot', 1002, 0).value(),
      ),
    ])
    expect<boolean>(await cat.idle()).toBe(true)
  })
})
