import { afterAll, describe, expect, test } from 'bun:test'

import {
  ActorProperty,
  ByteKeys,
  CacheSliceChangedEvent,
  ChangeGroupsRequest,
  CreateGameRequest,
  CreateGameResponse,
  CustomEvent,
  ErrorCode,
  ErrorInfoEvent,
  ErrorMessage,
  EventCaching,
  GameProperty,
  GetPropertiesRequest,
  GetPropertiesResponse,
  JoinGameRequest,
  JoinGameResponse,
  JoinMode,
  LeaveRequest,
  LeaveResponse,
  type PacketAdapter,
  PropertiesChangedEvent,
  RaiseEventRequest,
  RaiseEventResponse,
  RoomOptionFlag,
  RoomOptions,
  SetPropertiesRequest,
  SetPropertiesResponse,
} from '../../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
} from '../../../../src/photon/binary/index.ts'
import {
  Arcade,
  founding,
  type Player,
  seat,
  single,
  verdict,
} from '../../../fixtures/arcade/index.ts'

const arcade = Arcade.open({
  /**
   * Three slices fill a room cache
   */
  sliceLimit: 3,
  /**
   * Two events fill the actors' cache
   */
  actorEventCacheLimit: 2,
})
const { clock, feed } = arcade

afterAll(async (): Promise<void> => {
  await arcade.close()
})

/**
 * Player properties with only a nickname
 * @param name the nickname
 */
const named = (name: string): PhotonHashtable =>
  ByteKeys.table([[ActorProperty.PLAYER_NAME, PhotonValue.string(name)]])

/**
 * What a join or create answer says about the room
 * @param packet what the server answered
 */
const entered = (packet: PacketAdapter): unknown[] =>
  packet instanceof CreateGameResponse || packet instanceof JoinGameResponse
    ? [
        packet.entry?.actorNumber,
        packet.entry?.actors,
        packet.entry?.playerProperties,
      ]
    : verdict(packet)

describe('Photon room', (): void => {
  test('keeps quiet about joins, leaves and players when its options say so', async (): Promise<void> => {
    /**
     * Two players meet in a room with some option bits
     * @param name name of the room
     * @param flags room option bits
     */
    const meet = async (
      name: string,
      flags: number,
    ): Promise<[Player, Player, unknown[]]> => {
      const ann = await arcade.dial('ann')
      const bob = await arcade.dial('bob')
      const created = await ann.ask(
        CreateGameRequest.of(
          name,
          null,
          null,
          null,
          named('Ann'),
          true,
          RoomOptions.flagged(PhotonHashtable.of(), flags),
        ),
      )
      const alone = await ann.idle()
      const joined = await bob.ask(
        JoinGameRequest.of(
          name,
          JoinMode.DEFAULT,
          null,
          null,
          null,
          named('Bob'),
          true,
        ),
      )

      return [
        ann,
        bob,
        [
          entered(created),
          alone,
          entered(joined),
          await bob.idle(),
          await ann.idle(),
        ],
      ]
    }

    const [ann, bob, hushed] = await meet(
      'hush',
      RoomOptionFlag.SUPPRESS_ROOM_EVENTS,
    )
    const left = await bob.ask(LeaveRequest.of())
    const unheard = await ann.idle()

    const [cat, dan, muted] = await meet(
      'mute',
      RoomOptionFlag.SUPPRESS_PLAYER_INFO,
    )
    const own = await dan.ask(
      SetPropertiesRequest.actor(2, single('x', PhotonValue.int(1))),
    )
    const unseen = await cat.idle()
    await dan.send(SetPropertiesRequest.room(single('y', PhotonValue.int(2))))
    const shared = await cat.next()

    const anns = PhotonHashtable.of().set(
      PhotonValue.int(1),
      PhotonValue.hashtable(named('Ann')),
    )

    expect<unknown[]>(hushed).toEqual([
      [1, null, null],
      true,
      [2, null, anns],
      true,
      true,
    ])
    expect<unknown[]>([left, unheard]).toEqual([LeaveResponse.success(), true])
    expect<unknown[]>(muted).toEqual([
      [1, null, null],
      true,
      [2, null, null],
      true,
      true,
    ])
    expect<unknown[]>([own, unseen, shared]).toEqual([
      SetPropertiesResponse.success(),
      true,
      PropertiesChangedEvent.of(2, 0, single('y', PhotonValue.int(2))),
    ])
  })

  test('deletes null properties, echoes changes to the sender and reads and writes actor properties', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const one = PhotonValue.int(1)
    const two = PhotonValue.int(2)
    const x = PhotonValue.string('x')

    await seat(
      founding(
        'tidy',
        RoomOptionFlag.DELETE_NULL_PROPS |
          RoomOptionFlag.BROADCAST_PROPS_CHANGE_TO_ALL |
          RoomOptionFlag.PUBLISH_USER_ID,
      ),
      ann,
      bob,
    )

    await ann.send(SetPropertiesRequest.room(single('a', one)))
    const set = [...(await ann.take(2)), await bob.next()]
    await ann.send(SetPropertiesRequest.room(single('a', PhotonValue.null())))
    const cleared = [...(await ann.take(2)), await bob.next()]
    const room = await ann.ask(GetPropertiesRequest.of(1))

    await bob.send(
      SetPropertiesRequest.actor(
        1,
        named('Annie')
          .set(
            PhotonValue.byte(ActorProperty.USER_ID),
            PhotonValue.string('no'),
          )
          .set(x, one),
      ),
    )
    const renamed = [...(await bob.take(2)), await ann.next()]
    const missing = await bob.ask(
      SetPropertiesRequest.actor(9, single('x', one)),
    )
    await bob.send(
      SetPropertiesRequest.actor(1, single('x', two), single('x', one)),
    )
    await bob.take(2)
    await ann.next()
    const stale = await bob.ask(
      SetPropertiesRequest.actor(1, single('x', one), single('x', one)),
    )

    const listed = await ann.ask(GetPropertiesRequest.of(2, [1, 1, 7]))
    const picked = await ann.ask(
      GetPropertiesRequest.of(
        3,
        null,
        [x],
        [PhotonValue.byte(GameProperty.MAX_PLAYERS), PhotonValue.string('no')],
      ),
    )
    const change = PropertiesChangedEvent.of(1, 0, single('a', one))
    const removal = PropertiesChangedEvent.of(
      1,
      0,
      single('a', PhotonValue.null()),
    )
    const rename = PropertiesChangedEvent.of(2, 1, named('Annie').set(x, one))

    expect<PacketAdapter[][]>([set, cleared, renamed]).toEqual([
      [SetPropertiesResponse.success(), change, change],
      [SetPropertiesResponse.success(), removal, removal],
      [SetPropertiesResponse.success(), rename, rename],
    ])
    expect<unknown[]>([
      room instanceof GetPropertiesResponse
        ? room.gameProperties?.has(PhotonValue.string('a'))
        : null,
      verdict(missing),
      verdict(stale),
    ]).toEqual([
      false,
      [ErrorCode.OPERATION_INVALID, 'Actor with number 9 not found.'],
      [
        ErrorCode.OPERATION_INVALID,
        "CAS update failed: property='x' has value='2'",
      ],
    ])
    expect<PacketAdapter[]>([listed, picked]).toEqual([
      GetPropertiesResponse.success(
        PhotonHashtable.of().set(
          PhotonValue.int(1),
          PhotonValue.hashtable(
            named('Annie')
              .set(x, two)
              .set(
                PhotonValue.byte(ActorProperty.USER_ID),
                PhotonValue.string('ann'),
              ),
          ),
        ),
        null,
      ),
      GetPropertiesResponse.success(
        PhotonHashtable.of()
          .set(PhotonValue.int(1), PhotonValue.hashtable(single('x', two)))
          .set(
            PhotonValue.int(2),
            PhotonValue.hashtable(single('x', PhotonValue.null())),
          ),
        ByteKeys.table([[GameProperty.MAX_PLAYERS, PhotonValue.byte(0)]]).set(
          PhotonValue.string('no'),
          PhotonValue.null(),
        ),
      ),
    ])
  })

  test('moves players in and out of interest groups', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const cat = await arcade.dial('cat')

    /**
     * Changes a player's groups and waits for the server to take it in
     * @param player who changes groups
     * @param remove groups to leave, or null
     * @param add groups to join, or null
     */
    const regroup = async (
      player: Player,
      remove: readonly number[] | null,
      add: readonly number[] | null,
    ): Promise<void> => {
      await player.send(
        ChangeGroupsRequest.of(
          remove === null ? null : Uint8Array.from(remove),
          add === null ? null : Uint8Array.from(add),
        ),
      )
      await player.idle()
    }

    /**
     * Raises an event to a group and says who heard it
     * @param code event code
     * @param group which group
     */
    const heard = async (code: number, group: number): Promise<boolean[]> => {
      await ann.send(RaiseEventRequest.toGroup(code, null, group))
      await ann.idle()

      const answers = [await bob.ask(pinged()), await cat.ask(pinged())]
      const hits = answers.map<boolean>(
        (packet: PacketAdapter): boolean => packet instanceof CustomEvent,
      )

      for (const [index, player] of [bob, cat].entries()) {
        if (hits[index] === true) await player.next()
      }

      return hits
    }

    /**
     * A property read that always gets an answer
     */
    const pinged = (): GetPropertiesRequest => GetPropertiesRequest.of(0)

    await seat(founding('bands'), ann, bob, cat)

    await regroup(bob, null, [1, 2])
    await regroup(cat, null, [3])
    await regroup(cat, null, [])
    const everywhere = [await heard(1, 1), await heard(2, 3)]

    await regroup(bob, [1], null)
    const fewer = [await heard(3, 1), await heard(4, 2)]

    await regroup(cat, [], null)
    const none = [await heard(5, 2), await heard(6, 3)]

    expect<boolean[][][]>([everywhere, fewer, none]).toEqual([
      [
        [true, true],
        [false, true],
      ],
      [
        [false, true],
        [true, true],
      ],
      [
        [true, false],
        [false, false],
      ],
    ])
  })

  test('moves and purges cache slices, forgets leavers on request and stops caching past its limits', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const dan = await arcade.dial('dan')
    const text = (value: string): PhotonValue => PhotonValue.string(value)

    /**
     * Adds an event to the room cache
     * @param player who raises it
     * @param code event code
     * @param caching what the cache does with it
     */
    const kept = (
      player: Player,
      code: number,
      caching: number = EventCaching.ADD_TO_ROOM_CACHE,
    ): Promise<void> =>
      player.send(RaiseEventRequest.of(code, text(String(code)), caching))

    /**
     * A join that asks for the cache from one slice on
     * @param slice first slice to replay
     */
    const from = (slice: number): JoinGameRequest =>
      JoinGameRequest.of(
        'stack',
        JoinMode.DEFAULT,
        null,
        null,
        null,
        null,
        false,
        null,
        null,
        slice,
      )

    await seat(founding('stack'), ann)

    await kept(ann, 1)
    const moved = await ann.ask(
      RaiseEventRequest.cache(EventCaching.SLICE_SET_INDEX, 2),
    )
    await ann.send(RaiseEventRequest.cache(EventCaching.SLICE_SET_INDEX, 2))
    const unmoved = await ann.idle()
    await kept(ann, 2)
    const raised = await ann.ask(
      RaiseEventRequest.cache(EventCaching.SLICE_INCREASE_INDEX),
    )
    await kept(ann, 3)
    const refused = [
      await ann.ask(RaiseEventRequest.cache(EventCaching.SLICE_INCREASE_INDEX)),
      await ann.ask(
        RaiseEventRequest.cache(EventCaching.SLICE_PURGE_UP_TO_INDEX, 3),
      ),
      await ann.ask(RaiseEventRequest.cache(14)),
    ]
    await ann.send(
      RaiseEventRequest.cache(EventCaching.SLICE_PURGE_UP_TO_INDEX, 2),
    )
    const purged = await ann.idle()

    await bob.send(from(3))
    const latest = (await bob.take(4)).slice(2)
    await ann.next()
    const lost = await (await arcade.dial('cat')).ask(from(0))

    await kept(bob, 4)
    await ann.next()
    await kept(ann, 5, EventCaching.ADD_TO_ROOM_CACHE_GLOBAL)
    await bob.next()
    await bob.ask(LeaveRequest.of())
    await ann.next()
    const swept = await ann.ask(
      RaiseEventRequest.cache(
        EventCaching.REMOVE_FROM_ROOM_CACHE_FOR_ACTORS_LEFT,
      ),
    )
    await dan.send(JoinGameRequest.of('stack'))
    const replay = (await dan.take(7)).slice(2)
    await ann.next()

    expect<unknown[]>([moved, unmoved, raised, purged, swept]).toEqual([
      CacheSliceChangedEvent.of(2, 1),
      true,
      CacheSliceChangedEvent.of(3, 1),
      true,
      RaiseEventResponse.success(),
    ])
    expect<[number, string | null][]>(
      [...refused, lost].map<[number, string | null]>(verdict),
    ).toEqual([
      [ErrorCode.OPERATION_INVALID, 'Slice limit is exceeded. Limit is 3'],
      [
        ErrorCode.OPERATION_INVALID,
        'Purging uo to current slice=3 not allowed.',
      ],
      [ErrorCode.OPERATION_INVALID, 'Unknown cache operation=14.'],
      [ErrorCode.OPERATION_INVALID, 'Requested cache slice=0 not available.'],
    ])
    expect<PacketAdapter[][]>([latest, replay]).toEqual([
      [CacheSliceChangedEvent.of(3, 0), CustomEvent.of(3, 1, text('3'))],
      [
        CacheSliceChangedEvent.of(2, 0),
        CustomEvent.of(2, 1, text('2')),
        CacheSliceChangedEvent.of(3, 0),
        CustomEvent.of(3, 1, text('3')),
        CustomEvent.of(5, 0, text('5')),
      ],
    ])

    /**
     * Keeps one event in the sender's own cache
     * @param code event code
     */
    const merged = (code: number): Promise<void> =>
      ann.send(
        RaiseEventRequest.of(
          code,
          PhotonValue.hashtable(single('k', PhotonValue.int(code))),
          EventCaching.MERGE_CACHE,
        ),
      )

    await merged(10)
    await merged(11)
    await dan.take(2)
    await merged(12)
    const closing = [...(await ann.take(2)), ...(await dan.take(3))]
    await ann.send(RaiseEventRequest.of(13))
    const repeated = [await ann.next(), ...(await dan.take(2))]
    const barred = await (
      await arcade.dial('eve')
    ).ask(JoinGameRequest.of('stack', JoinMode.REJOIN_ONLY))

    const shut = PropertiesChangedEvent.of(
      0,
      0,
      ByteKeys.table([[GameProperty.IS_OPEN, PhotonValue.bool(false)]]),
    )
    const first = ErrorInfoEvent.of(
      ErrorMessage.ROOM_CLOSED_CACHED_EVENTS_LIMIT_EXCEEDED,
    )
    const later = ErrorInfoEvent.of(ErrorMessage.CACHED_EVENTS_LIMIT_EXCEEDED)

    expect<PacketAdapter[][]>([closing, repeated]).toEqual([
      [
        shut,
        first,
        shut,
        first,
        CustomEvent.of(
          12,
          1,
          PhotonValue.hashtable(single('k', PhotonValue.int(12))),
        ),
      ],
      [later, later, CustomEvent.of(13, 1)],
    ])
    expect<[number, string | null]>(verdict(barred)).toEqual([
      ErrorCode.EVENT_CACHE_EXCEEDED,
      ErrorMessage.REJOINING_BLOCKED_CACHE_EXCEEDED,
    ])
  })

  test('takes only the default plugin and hangs up after a refused create', async (): Promise<void> => {
    /**
     * Asks for a room with some plugins on a fresh connection
     * @param name name of the room
     * @param plugins plugins to ask for
     */
    const plugged = async (
      name: string,
      plugins: readonly string[],
    ): Promise<[Player, PacketAdapter]> => {
      const player = await arcade.dial(name)
      return [
        player,
        await player.ask(founding(name, 0, null, 0, 0, null, plugins)),
      ]
    }

    const [, fine] = await plugged('plain', ['Default'])
    const [guest, other] = await plugged('fancy', ['Other'])
    const [, two] = await plugged('double', ['A', 'B'])
    const [, blank] = await plugged('blank', [''])
    const after = await guest.ask(founding('fancy'))

    clock.advance(3000)
    await guest.channel.closed

    expect<unknown[]>([
      entered(fine),
      verdict(other),
      verdict(two),
      verdict(blank),
      verdict(after),
      feed.removed.includes('fancy'),
      feed.removed.includes('plain'),
    ]).toEqual([
      [1, [1], null],
      [
        ErrorCode.PLUGIN_MISMATCH,
        "Plugin Mismatch requested='Other' got ErrorPlugin with message:'PluginManager initialization failed.'",
      ],
      [
        ErrorCode.PLUGIN_MISMATCH,
        'Currently only one plugin per game supported.',
      ],
      [ErrorCode.PLUGIN_MISMATCH, "Plugin Mismatch requested='' got='Default'"],
      [
        ErrorCode.OPERATION_DENIED,
        ErrorMessage.OPERATION_NOT_ALLOWED_ON_JOIN_STAGE,
      ],
      true,
      false,
    ])
  })

  test('gives a seat back by actor number and to a second connection of the same login', async (): Promise<void> => {
    const ann = await arcade.dial('ann')
    const bob = await arcade.dial('bob')
    const pass = arcade.ticket('bob')

    /**
     * A join that names the seat to come back to
     * @param number actor number of the seat
     */
    const numbered = (number: number): JoinGameRequest =>
      JoinGameRequest.of(
        'cabin',
        JoinMode.DEFAULT,
        null,
        null,
        null,
        null,
        false,
        null,
        number,
      )

    const created = await ann.ask(
      CreateGameRequest.of(
        'cabin',
        null,
        null,
        null,
        null,
        false,
        RoomOptions.of(
          PhotonHashtable.of(),
          null,
          5000,
          1000,
          null,
          true,
          false,
        ),
      ),
    )
    await ann.next()
    await bob.send(JoinGameRequest.of('cabin'))
    await bob.take(2)
    await ann.next()
    await bob.ask(LeaveRequest.of(true))
    await ann.next()

    const absent = await (await arcade.dial('zed')).ask(numbered(9))
    const stranger = await (await arcade.dial('zed')).ask(numbered(2))
    const first = await arcade.dial('bob', pass)
    const back = await first.ask(numbered(2))
    await ann.next()
    const busy = await (await arcade.dial('bob')).ask(numbered(2))
    const second = await arcade.dial('bob', pass)
    const again = await second.ask(numbered(2))
    await first.channel.closed
    await ann.next()
    const unnamed = await (
      await arcade.dial('new')
    ).ask(JoinGameRequest.of('cabin', JoinMode.REJOIN_ONLY))

    expect<unknown[]>([
      created instanceof CreateGameResponse ? created.entry?.flags : null,
      verdict(absent),
      verdict(stranger),
      entered(back).slice(0, 2),
      verdict(busy),
      entered(again).slice(0, 2),
      await ann.idle(),
      verdict(unnamed),
    ]).toEqual([
      RoomOptionFlag.DELETE_CACHE_ON_LEAVE,
      [
        ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
        'Rejoin failed: actor nr=9 not found.',
      ],
      [
        ErrorCode.INTERNAL_SERVER_ERROR,
        "Rejoin failed: userId of peer doesn't match userid of actor.",
      ],
      [2, [1, 2]],
      [
        ErrorCode.JOIN_FAILED_FOUND_ACTIVE_JOINER,
        "Join failed: ActorId '2' already joined the specified game (JoinMode=2).",
      ],
      [2, [1, 2]],
      true,
      [
        ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
        'Actor with number 0 not found.',
      ],
    ])
  })
})
