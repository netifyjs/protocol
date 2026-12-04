import { afterAll, describe, expect, test } from 'bun:test'

import {
  ActorProperty,
  ByteKeys,
  ChangeGroupsRequest,
  CreateGameRequest,
  CreateGameResponse,
  CustomEvent,
  ErrorCode,
  ErrorInfoEvent,
  EventCaching,
  GameProperty,
  GetPropertiesRequest,
  GetPropertiesResponse,
  JoinGameRequest,
  JoinGameResponse,
  JoinMode,
  LeaveRequest,
  RaiseEventRequest,
  ReceiverGroup,
  RoomOptions,
  SetPropertiesRequest,
  WebFlag,
} from '../../../../src/photon/balancing/index.ts'
import {
  type PhotonHashtable,
  PhotonValue,
} from '../../../../src/photon/binary/index.ts'
import {
  Arcade,
  founding,
  type Player,
  single,
  verdict,
} from '../../../fixtures/arcade/index.ts'
import {
  Webhook,
  type WebhookCall,
  type WebhookReply,
} from '../../../fixtures/webhook/index.ts'

/**
 * One hook as a test reads it
 */
type Hook = {
  /**
   * Path and query string
   */
  readonly uri: string

  /**
   * The JSON body
   */
  readonly body: Record<string, unknown>
}

/**
 * The answer that takes a hook
 */
const fine: WebhookReply = { body: '{"ResultCode":0}' }

/**
 * Failures the servers reported
 */
const failures: string[] = []

/**
 * Picks the answers of the saving web service, swapped by the tests
 */
let answer: (
  call: WebhookCall,
) => WebhookReply | Promise<WebhookReply> = (): WebhookReply => fine

const plain = await Webhook.open((): WebhookReply => fine)
const saving = await Webhook.open(
  (call: WebhookCall): WebhookReply | Promise<WebhookReply> => answer(call),
)

const arcade = Arcade.open({
  /**
   * Every hook there is, none of them awaited
   */
  hooks: {
    /**
     * Tags in the path and a query string of its own
     */
    baseUrl: `${plain.url}/{AppId}/{AppVersion}/{Region}?key=1&cloud={Cloud}`,
    /**
     * Hears about new rooms
     */
    pathCreate: 'create',
    /**
     * Hears about rooms that close
     */
    pathClose: 'close',
    /**
     * Hears about joins
     */
    pathJoin: 'join',
    /**
     * Hears about actors that leave
     */
    pathLeave: 'leave',
    /**
     * Gets forwarded events
     */
    pathEvent: ' event ',
    /**
     * Gets forwarded property changes
     */
    pathGameProperties: 'props',
    /**
     * Goes into the Region field and tag
     */
    region: 'eu',
    /**
     * Loses its spaces in the address
     */
    cloud: ' my cloud ',
    /**
     * One header that's sent and one .NET refuses
     */
    customHttpHeaders: { 'X-Custom': 'yes', 'Content-Length': '3' },
    /**
     * Keeps the test log clean
     */
    failed: (message: string): void => {
      failures.push(message)
    },
  },
  /**
   * One forwarded operation a second
   */
  httpForwardLimit: 2,
  /**
   * Checks for quiet clients
   */
  lastTouchLimit: 30,
})
const vault = Arcade.open({
  /**
   * Rooms are saved and loaded
   */
  hooks: {
    /**
     * The web service the tests script
     */
    baseUrl: saving.url,
    /**
     * Asked before a room opens
     */
    pathCreate: 'create',
    /**
     * Gets the room as it closes
     */
    pathClose: 'close',
    /**
     * Gives saved rooms back
     */
    pathLoad: 'load',
    /**
     * Hears about actors that leave
     */
    pathLeave: 'leave',
    /**
     * Gets forwarded events
     */
    pathEvent: 'event',
    /**
     * Switches saving on
     */
    isPersistent: true,
    /**
     * Tells clients about failed hooks
     */
    hasErrorInfo: true,
    /**
     * One more try after a failure
     */
    retries: 1,
    /**
     * Keeps the test log clean
     */
    failed: (message: string): void => {
      failures.push(message)
    },
  },
})

const watched = Arcade.open({
  /**
   * Only told about actors that leave
   */
  hooks: { baseUrl: plain.url, pathLeave: 'leave' },
  /**
   * Drops a client after a moment of silence
   */
  inactivityTimeout: 100,
})

afterAll(async (): Promise<void> => {
  await arcade.close()
  await watched.close()
  await vault.close()
  await plain.stop()
  await saving.stop()
})

/**
 * Player properties with only a nickname
 * @param name the nickname
 */
const named = (name: string): PhotonHashtable =>
  ByteKeys.table([[ActorProperty.PLAYER_NAME, PhotonValue.string(name)]])

/**
 * The hooks a web service got from a count on, once enough arrived
 * @param service the web service
 * @param from how many hooks came before
 * @param count how many to wait for
 */
const hooks = async (
  service: Webhook,
  from: number,
  count: number,
): Promise<Hook[]> => {
  while (service.calls.length < from + count) {
    await Bun.sleep(2)
  }

  return service.calls.slice(from).map<Hook>((call: WebhookCall): Hook => ({
    uri: call.uri,
    body: JSON.parse(call.body) as Record<string, unknown>,
  }))
}

/**
 * The first hook that passes a test, once it arrived
 * @param service the web service
 * @param wanted says whether a hook is the one
 */
const heard = async (
  service: Webhook,
  wanted: (body: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> => {
  for (;;) {
    for (const call of service.calls) {
      const body = JSON.parse(call.body) as Record<string, unknown>
      if (wanted(body)) return body
    }

    await Bun.sleep(2)
  }
}

/**
 * The bodies of some hooks without the fields every hook carries
 * @param calls hooks as a web service got them
 */
const told = (calls: readonly Hook[]): Record<string, unknown>[] =>
  calls.map<Record<string, unknown>>((call: Hook): Record<string, unknown> =>
    Object.fromEntries<unknown>(
      Object.entries(call.body).filter(
        (entry: [string, unknown]): boolean =>
          !['AppId', 'AppVersion', 'Region', 'GameId'].includes(entry[0]),
      ),
    ),
  )

/**
 * A promise with its resolver next to it
 */
const deferred = (): {
  readonly promise: Promise<WebhookReply>
  readonly resolve: (reply: WebhookReply) => void
} => Promise.withResolvers<WebhookReply>()

/**
 * A client whose token carries values from custom authentication
 * @param server where it logs in
 * @param userId who's playing
 */
const trusted = (server: Arcade, userId: string): Promise<Player> =>
  server.dial(
    userId,
    PhotonValue.string(
      server.authority.seal(
        server.authority.issue({
          /**
           * The game every test uses
           */
          applicationId: 'app',
          /**
           * The version every test uses
           */
          applicationVersion: '1.0',
          /**
           * Who's playing
           */
          userId,
          /**
           * What custom authentication left behind
           */
          authCookie: { secret: 'tea' },
        }),
        false,
      ),
    ),
  )

describe('Photon Game Server WebHooks', (): void => {
  test('tells the web service about a room from its creation to its end', async (): Promise<void> => {
    const ann = await trusted(arcade, 'ann')
    const bob = await arcade.dial('bob')
    const forward = WebFlag.HTTP_FORWARD
    const listed = ByteKeys.table([
      [GameProperty.MAX_PLAYERS, PhotonValue.byte(4)],
      [GameProperty.IS_VISIBLE, PhotonValue.bool(false)],
      [
        GameProperty.PROPS_LISTED_IN_LOBBY,
        PhotonValue.objects([PhotonValue.string('map')]),
      ],
    ])
      .set(PhotonValue.string('map'), PhotonValue.string('dune'))
      .set(PhotonValue.string('turn'), PhotonValue.int(1))

    await ann.send(
      CreateGameRequest.of(
        'life',
        null,
        ['bob'],
        null,
        named('Ann'),
        false,
        RoomOptions.flagged(listed, 0, 0, 500),
      ),
    )
    await ann.take(2)
    await bob.send(
      JoinGameRequest.of(
        'life',
        JoinMode.DEFAULT,
        null,
        null,
        null,
        named('Bob'),
      ),
    )
    await bob.take(2)
    await ann.next()

    await ann.send(RaiseEventRequest.of(9, PhotonValue.string('unseen')))
    await ann.send(
      RaiseEventRequest.of(
        7,
        PhotonValue.hashtable(
          single('move', PhotonValue.bytes(Uint8Array.of(1, 2))).set(
            PhotonValue.byte(1),
            PhotonValue.int(5),
          ),
        ),
        EventCaching.DO_NOT_CACHE,
        ReceiverGroup.OTHERS,
        null,
        0,
        forward | WebFlag.SEND_AUTH_COOKIE | WebFlag.SEND_STATE,
      ),
    )
    arcade.clock.advance(1000)
    await bob.ask(
      SetPropertiesRequest.room(
        single('turn', PhotonValue.int(2)),
        null,
        forward,
      ),
    )
    arcade.clock.advance(1000)
    await ann.ask(
      SetPropertiesRequest.actor(
        2,
        single('team', PhotonValue.string('red')),
        null,
        forward,
      ),
    )
    await bob.ask(LeaveRequest.of(false, WebFlag.SEND_AUTH_COOKIE))
    await ann.channel.close()

    const before = await hooks(plain, 0, 7)
    arcade.clock.advance(500)
    const calls = await hooks(plain, 0, 8)

    expect<number>(before.length).toBe(7)
    expect<string[]>(
      calls.map<string>((call: Hook): string => call.uri),
    ).toEqual(
      [
        'create',
        'join',
        'event',
        'props',
        'props',
        'leave',
        'leave',
        'close',
      ].map<string>(
        (path: string): string => `/app/1.0/eu/${path}?key=1&cloud=mycloud`,
      ),
    )
    expect<unknown[]>([
      plain.calls[0]?.method,
      plain.calls[0]?.type,
      plain.calls[0]?.accept,
      plain.calls[0]?.custom,
      plain.calls[0]?.body,
    ]).toEqual([
      'POST',
      'application/json',
      'application/json',
      'yes',
      '{"ActorNr":1,"AppVersion":"1.0","AppId":"app","CreateOptions":{"MaxPlayers":4,"IsVisible":false,"LobbyId":null,"LobbyType":0,"CustomProperties":{"map":"dune"},"EmptyRoomTTL":500,"PlayerTTL":0,"CheckUserOnJoin":true,"DeleteCacheOnLeave":false,"SuppressRoomEvents":false,"PublishUserId":false,"ExpectedUsers":["bob"]},"GameId":"life","Region":"eu","Type":"Create","UserId":"ann","Nickname":"Ann","AuthCookie":{"secret":"tea"}}',
    ])
    expect<unknown>(told(calls.slice(1))).toEqual([
      { ActorNr: 2, Type: 'Join', UserId: 'bob', Nickname: 'Bob' },
      {
        ActorNr: 1,
        Data: { '1': 5, move: 'AQI=' },
        Type: 'Event',
        UserId: 'ann',
        Nickname: 'Ann',
        AuthCookie: { secret: 'tea' },
        EvCode: 7,
      },
      {
        ActorNr: 2,
        Properties: { turn: 2 },
        Type: 'Game',
        UserId: 'bob',
        Nickname: 'Bob',
      },
      {
        ActorNr: 1,
        Properties: { team: 'red' },
        Type: 'Actor',
        UserId: 'ann',
        Nickname: 'Ann',
        TargetActor: 2,
      },
      {
        ActorNr: 2,
        IsInactive: false,
        Reason: '101',
        Type: 'LeaveRequest',
        UserId: 'bob',
        Nickname: 'Bob',
      },
      {
        ActorNr: 1,
        IsInactive: false,
        Reason: '0',
        Type: 'ClientDisconnect',
        UserId: 'ann',
        Nickname: 'Ann',
      },
      { ActorCount: 0, Type: 'Close' },
    ])
  })

  test('refuses operations past the forward limit, strange plugins and full rooms', async (): Promise<void> => {
    const sent = plain.calls.length
    const cat = await arcade.dial('cat')
    const dan = await arcade.dial('dan')
    const eve = await arcade.dial('eve')
    const forwarded = RaiseEventRequest.of(
      1,
      null,
      EventCaching.DO_NOT_CACHE,
      ReceiverGroup.OTHERS,
      null,
      0,
      WebFlag.HTTP_FORWARD,
    )

    const refused = [
      verdict(await dan.ask(founding('odd', 0, null, 0, 0, null, []))),
      verdict(await eve.ask(founding('odd', 0, null, 0, 0, null, ['Other']))),
    ]
    await cat.send(
      founding(
        'tight',
        0,
        ByteKeys.table([[GameProperty.MAX_PLAYERS, PhotonValue.byte(1)]]),
        0,
        0,
        null,
        ['Webhooks'],
      ),
    )
    await cat.take(2)
    await cat.send(forwarded)
    await cat.send(forwarded)
    const limited = verdict(await cat.ask(forwarded))
    const full = verdict(
      await (
        await arcade.dial('fay')
      ).ask(
        JoinGameRequest.of(
          'tight',
          JoinMode.DEFAULT,
          null,
          null,
          null,
          named('Fay'),
        ),
      ),
    )
    const calls = await hooks(plain, sent, 4)

    expect<unknown>([refused, limited, full]).toEqual([
      [
        [
          ErrorCode.PLUGIN_MISMATCH,
          "Room is setup with unexpected plugin 'Webhooks' - instead of default (none).",
        ],
        [
          ErrorCode.PLUGIN_MISMATCH,
          "Plugin Mismatch requested='Other' got='Webhooks'",
        ],
      ],
      [ErrorCode.HTTP_LIMIT_REACHED, expect.any(String)],
      [ErrorCode.GAME_FULL, expect.any(String)],
    ])
    expect<unknown>(
      told(calls).map<unknown>((body: Record<string, unknown>): unknown => [
        body['Type'],
        body['ActorNr'],
        body['Nickname'],
        body['Reason'],
      ]),
    ).toEqual([
      ['Create', 1, '', undefined],
      ['Event', 1, '', undefined],
      ['Event', 1, '', undefined],
      ['ServerDisconnect', -1, 'Fay', '3'],
    ])
  })

  test('names the reason a quiet or silent client was dropped for', async (): Promise<void> => {
    const gus = await arcade.dial('gus')

    const hal = await watched.dial('hal')

    await gus.send(founding('still', 0, null, 60_000))
    await gus.take(2)
    arcade.clock.advance(60_000)
    await hal.send(founding('hush'))
    await hal.take(2)
    const silenced = await heard(
      plain,
      (body: Record<string, unknown>): boolean => body['UserId'] === 'hal',
    )

    expect<unknown>([silenced['Type'], silenced['Reason']]).toEqual([
      'TimeoutDisconnect',
      '4',
    ])
    expect<unknown>(
      await heard(
        plain,
        (body: Record<string, unknown>): boolean =>
          body['UserId'] === 'gus' && body['Type'] !== 'Create',
      ),
    ).toEqual({
      ActorNr: 1,
      AppVersion: '1.0',
      AppId: 'app',
      GameId: 'still',
      IsInactive: true,
      Reason: '103',
      Region: 'eu',
      Type: 'PeerLastTouchTimedout',
      UserId: 'gus',
      Nickname: '',
    })
  })

  test('holds a room back for the web service and refuses in its words', async (): Promise<void> => {
    const sent = saving.calls.length
    const slow = deferred()
    const ann = await vault.dial('ann')
    const bob = await vault.dial('bob')
    const url = `${saving.url}/create?`
    answer = (call: WebhookCall): WebhookReply | Promise<WebhookReply> =>
      call.body.includes('"GameId":"slow"')
        ? slow.promise
        : { body: '{"ResultCode":3,"Message":"no"}' }

    await ann.send(founding('slow'))
    await bob.send(JoinGameRequest.of('slow'))
    const waiting = [await ann.idle(), await bob.idle()]
    slow.resolve(fine)
    const opened = [(await ann.take(2))[0], (await bob.take(2))[0]]
    const denied = verdict(
      await (await vault.dial('cat')).ask(founding('denied')),
    )
    const dropped = verdict(
      await (
        await vault.dial('dan')
      ).ask(JoinGameRequest.of('lost', JoinMode.CREATE_IF_NOT_EXISTS)),
    )
    const calls = await hooks(saving, sent, 3)

    expect<unknown>([
      waiting,
      opened[0] instanceof CreateGameResponse && opened[0].succeeded,
      opened[1] instanceof JoinGameResponse && opened[1].entry?.actorNumber,
    ]).toEqual([[true, true], true, 2])
    expect<unknown>([denied, dropped]).toEqual([
      [
        ErrorCode.PLUGIN_REPORTED_ERROR,
        `Failed to create game on ${url} : Error response ResultCode='3' Message='no'.`,
      ],
      [
        ErrorCode.PLUGIN_REPORTED_ERROR,
        `Failed to load state from ${saving.url}/load? : Error response ResultCode='3' Message='no'.`,
      ],
    ])
    expect<unknown>(
      calls.map<unknown>((call: Hook): unknown => [
        call.uri,
        call.body['Type'],
        call.body['GameId'],
        call.body['CreateIfNotExists'],
      ]),
    ).toEqual([
      ['/create?', 'Create', 'slow', undefined],
      ['/create?', 'Create', 'denied', undefined],
      ['/load?', 'Load', 'lost', true],
    ])
    expect<string[]>(failures.slice(-2)).toEqual([
      `Failed to create game on ${url} : Error response ResultCode='3' Message='no'.`,
      `Failed to load state from ${saving.url}/load? : Error response ResultCode='3' Message='no'.`,
    ])
  })

  test('saves a room with kept seats and loads it for whoever comes back', async (): Promise<void> => {
    const sent = saving.calls.length
    const ann = await vault.dial('ann')
    const bob = await vault.dial('bob')
    let saved: unknown = null
    answer = (call: WebhookCall): WebhookReply => {
      const body = JSON.parse(call.body) as Record<string, unknown>
      if (body['Type'] === 'Save') saved = body['State']

      return {
        body: JSON.stringify(
          body['Type'] === 'Load'
            ? { ResultCode: 0, State: saved }
            : { ResultCode: 0 },
        ),
      }
    }

    await ann.send(
      CreateGameRequest.of(
        'saga',
        null,
        null,
        null,
        named('Ann'),
        false,
        RoomOptions.flagged(
          single('map', PhotonValue.string('dune')),
          0,
          60_000,
        ),
      ),
    )
    await ann.take(2)
    await ann.send(ChangeGroupsRequest.of(null, Uint8Array.of(4)))
    await ann.send(
      RaiseEventRequest.of(
        5,
        PhotonValue.string('kept'),
        EventCaching.ADD_TO_ROOM_CACHE,
        ReceiverGroup.OTHERS,
      ),
    )
    vault.clock.advance(1000)
    await ann.ask(LeaveRequest.of(true))
    const closing = await hooks(saving, sent, 3)

    await bob.send(JoinGameRequest.of('saga'))
    const [joined, , replayed] = await bob.take(3)
    const again = await vault.dial('ann')
    await again.send(
      JoinGameRequest.of(
        'saga',
        JoinMode.REJOIN_ONLY,
        null,
        null,
        null,
        null,
        false,
        null,
        1,
      ),
    )
    const [back] = await again.take(3)
    await bob.next()
    await again.ask(LeaveRequest.of(true))
    vault.clock.advance(60_000)
    await bob.channel.close()
    const later = await hooks(saving, sent + 3, 5)
    const state = closing[2]?.body['State'] as Record<string, unknown>

    expect<unknown>(
      told(closing.slice(1)).map<unknown>(
        (body: Record<string, unknown>): unknown => ({ ...body, State: null }),
      ),
    ).toEqual([
      {
        ActorNr: 1,
        IsInactive: true,
        Reason: '101',
        Type: 'LeaveRequest',
        UserId: 'ann',
        Nickname: 'Ann',
        State: null,
      },
      { ActorCount: 1, Type: 'Save', State: null },
    ])
    expect<unknown>({ ...state, Binary: null, DebugInfo: null }).toEqual({
      ActorCounter: 1,
      ActorList: [
        {
          ActorNr: 1,
          UserId: 'ann',
          Nickname: 'Ann',
          Binary: 'RGIAAAEBRAAAAAFi/3MAA0Fubg==',
          DeactivationTime: new Date(vault.clock.now() - 60_000).toISOString(),
          DEBUG_BINARY: { '1': { '255': 'Ann' } },
        },
      ],
      Binary: null,
      CheckUserOnJoin: true,
      CustomProperties: {},
      DeleteCacheOnLeave: false,
      EmptyRoomTTL: 0,
      IsOpen: true,
      IsVisible: true,
      LobbyType: 0,
      MaxPlayers: 0,
      PlayerTTL: 60_000,
      SuppressRoomEvents: false,
      Slice: 0,
      DebugInfo: null,
      ExcludedActors: [],
      PublishUserId: false,
      ExpectedUsers: [],
      RoomFlags: 1,
    })
    expect<unknown>(state['DebugInfo']).toEqual({
      DEBUG_PROPERTIES_18: { map: 'dune' },
      DEBUG_EVENTS_19: { '0': [[1, 5, 'kept']] },
      DEBUG_GROUPS_20: { '4': [1] },
    })
    expect<unknown>([
      joined instanceof JoinGameResponse && [
        joined.entry?.actorNumber,
        joined.entry?.actors,
        joined.entry?.gameProperties?.get(PhotonValue.string('map'))?.text(),
      ],
      replayed instanceof CustomEvent && [
        replayed.code,
        replayed.sender,
        replayed.data?.text(),
      ],
      back instanceof JoinGameResponse && back.entry?.actorNumber,
    ]).toEqual([[2, [2, 1], 'dune'], [5, 1, 'kept'], 1])
    expect<unknown>(told(later)).toEqual([
      {
        ActorNr: 0,
        CreateIfNotExists: false,
        CreateOptions: expect.any(Object) as unknown,
        Type: 'Load',
        UserId: 'bob',
        Nickname: '',
      },
      {
        ActorNr: 1,
        IsInactive: true,
        Reason: '101',
        Type: 'LeaveRequest',
        UserId: 'ann',
        Nickname: 'Ann',
      },
      {
        ActorNr: 1,
        IsInactive: false,
        Reason: '102',
        Type: 'PlayerTtlTimedOut',
        UserId: 'ann',
        Nickname: 'Ann',
      },
      {
        ActorNr: 2,
        IsInactive: true,
        Reason: '0',
        Type: 'ClientDisconnect',
        UserId: 'bob',
        Nickname: '',
      },
      { ActorCount: 1, State: expect.any(Object) as unknown, Type: 'Save' },
    ])
  })

  test('holds a room for a synchronous forward and tells clients about failed ones', async (): Promise<void> => {
    const sent = saving.calls.length
    const slow = deferred()
    const cal = await vault.dial('cal')
    const dee = await vault.dial('dee')
    const eve = await vault.dial('eve')
    const flags = WebFlag.HTTP_FORWARD | WebFlag.SEND_SYNC | WebFlag.SEND_STATE
    const unreadable = '{"ResultCode":0,"State":{"Binary":{"18":"RA=="}}}'
    answer = (call: WebhookCall): WebhookReply | Promise<WebhookReply> => {
      if (call.body.includes('"Data":"slow"')) return slow.promise
      if (call.body.includes('"Data":"bad"')) return { status: 500, body: '' }
      if (call.body.includes('"GameId":"torn"')) return { body: unreadable }

      return fine
    }

    await cal.send(founding('sync'))
    await cal.take(2)
    await cal.send(
      RaiseEventRequest.of(
        1,
        PhotonValue.string('slow'),
        EventCaching.DO_NOT_CACHE,
        ReceiverGroup.ALL,
        null,
        0,
        flags,
      ),
    )
    await cal.send(GetPropertiesRequest.of())
    const held = [await cal.next(), await cal.idle()]
    slow.resolve(fine)
    const released = await cal.next()
    const failed = await cal.ask(
      RaiseEventRequest.of(
        2,
        PhotonValue.string('bad'),
        EventCaching.DO_NOT_CACHE,
        ReceiverGroup.OTHERS,
        null,
        0,
        WebFlag.HTTP_FORWARD,
      ),
    )
    await dee.send(JoinGameRequest.of('bare', JoinMode.CREATE_IF_NOT_EXISTS))
    const [started] = await dee.take(2)
    const torn = verdict(
      await eve.ask(JoinGameRequest.of('torn', JoinMode.CREATE_IF_NOT_EXISTS)),
    )
    await cal.channel.close()
    const calls = await hooks(saving, sent, 8)
    const forwarded = calls[1]?.body ?? {}
    const state = forwarded['State'] as Record<string, unknown>
    const url = `${saving.url}/event?`

    expect<unknown>([
      held[0] instanceof CustomEvent && held[0].code,
      held[1],
      released instanceof GetPropertiesResponse,
      failed instanceof ErrorInfoEvent && failed.info,
      started instanceof JoinGameResponse && started.entry?.actorNumber,
      torn,
    ]).toEqual([
      1,
      true,
      true,
      `Failed to forward request to ${url} : 'Answer' httpcode=500 webstatus=7 response='', HttpQueueResult=5.`,
      1,
      [
        ErrorCode.PLUGIN_REPORTED_ERROR,
        expect.stringContaining(
          `Failed to load state from ${saving.url}/load? : Exception='`,
        ),
      ],
    ])
    expect<unknown>([
      { ...forwarded, State: null },
      state['ActorCounter'],
      state['ActorList'],
    ]).toEqual([
      {
        ActorNr: 1,
        AppVersion: '1.0',
        AppId: 'app',
        Data: 'slow',
        GameId: 'sync',
        Region: '',
        State: null,
        Type: 'Event',
        UserId: 'cal',
        Nickname: '',
        EvCode: 1,
      },
      1,
      [expect.objectContaining({ ActorNr: 1, UserId: 'cal', IsActive: true })],
    ])
    expect<unknown>(
      calls
        .slice(2)
        .map<unknown>((call: Hook): unknown => [
          call.body['Type'],
          call.body['GameId'],
          call.body['Data'] ?? call.body['ActorCount'],
        ]),
    ).toEqual([
      ['Event', 'sync', 'bad'],
      ['Event', 'sync', 'bad'],
      ['Load', 'bare', undefined],
      ['Load', 'torn', undefined],
      ['ClientDisconnect', 'sync', undefined],
      ['Close', 'sync', 0],
    ])
  })
})
