import { describe, expect, test } from 'bun:test'

import {
  PhotonHashtable,
  PhotonValue,
} from '../../../../src/photon/binary/index.ts'
import type { RoomSnapshot } from '../../../../src/photon/game/index.ts'
import { GameStates } from '../../../../src/photon/hooks/index.ts'
import { JsonValues } from '../../../../src/photon/message/json/values/index.ts'

/**
 * A table from keys and values in turn
 * @param pairs a key, then its value, and so on
 */
const table = (...pairs: readonly PhotonValue[]): PhotonHashtable => {
  const made = PhotonHashtable.of()
  for (let index = 0; index < pairs.length; index += 2) {
    made.set(
      pairs[index] ?? PhotonValue.null(),
      pairs[index + 1] ?? PhotonValue.null(),
    )
  }

  return made
}

const cached = { actor: 3, code: 0, data: PhotonValue.string('data') }

/**
 * The room of Photon's own sample state, with an interest group on top
 */
const sample: RoomSnapshot = {
  counter: 3,
  actors: [
    {
      number: 1,
      userId: 'MyUserId1',
      active: false,
      properties: table(
        PhotonValue.string('player_id'),
        PhotonValue.string('12345'),
        PhotonValue.byte(255),
        PhotonValue.string('MyPlayer1'),
      ),
      deactivatedAt: 86_400_000,
    },
    {
      number: 3,
      userId: 'MyUserId0',
      active: true,
      properties: table(PhotonValue.byte(255), PhotonValue.string('MyPlayer0')),
      deactivatedAt: null,
    },
  ],
  properties: table(
    PhotonValue.string('prop1Key'),
    PhotonValue.string('prop1Val'),
    PhotonValue.string('prop2Key'),
    PhotonValue.string('prop2Val'),
    PhotonValue.string('lobby4Key'),
    PhotonValue.string('test1b'),
    PhotonValue.string('lobby3Key'),
    PhotonValue.string('test1a'),
    PhotonValue.string('map_name'),
    PhotonValue.string('mymap'),
    PhotonValue.string('turn'),
    PhotonValue.int(1),
    PhotonValue.byte(250),
    PhotonValue.objects([
      PhotonValue.string('lobby3Key'),
      PhotonValue.string('lobby4Key'),
    ]),
  ),
  slices: [{ index: 0, events: [cached, cached, cached] }],
  groups: new Map<number, readonly number[]>([[2, [1, 3]]]),
  emptyRoomTtl: 0,
  isOpen: true,
  isVisible: true,
  lobbyId: null,
  lobbyType: 0,
  lobbyProperties: [
    PhotonValue.string('lobby3Key'),
    PhotonValue.string('lobby4Key'),
  ],
  maxPlayers: 4,
  playerTtl: 2_147_483_647,
  slice: 0,
  flags: 1,
  excluded: [{ userId: 'cheat', reason: 1 }],
  expected: ['late'],
}

/**
 * A table as plain JSON
 * @param properties what to show
 */
const plain = (properties: PhotonHashtable | null): unknown =>
  JsonValues.write(PhotonValue.hashtable(properties ?? PhotonHashtable.of()))

describe('Photon WebHooks game state', (): void => {
  test('writes the members and binary parts the stock server writes', (): void => {
    const state = GameStates.write(sample)
    const actors = state['ActorList'] as Record<string, unknown>[]
    const binary = state['Binary'] as Record<string, string>

    expect<string[]>(Object.keys(state)).toEqual([
      'ActorCounter',
      'ActorList',
      'Binary',
      'CheckUserOnJoin',
      'CustomProperties',
      'DeleteCacheOnLeave',
      'EmptyRoomTTL',
      'IsOpen',
      'IsVisible',
      'LobbyType',
      'LobbyProperties',
      'MaxPlayers',
      'PlayerTTL',
      'SuppressRoomEvents',
      'Slice',
      'DebugInfo',
      'ExcludedActors',
      'PublishUserId',
      'ExpectedUsers',
      'RoomFlags',
    ])
    expect<unknown>(actors).toEqual([
      {
        ActorNr: 1,
        UserId: 'MyUserId1',
        Nickname: 'MyPlayer1',
        Binary: 'RGIAAAEBRAAAAAJzAAlwbGF5ZXJfaWRzAAUxMjM0NWL/cwAJTXlQbGF5ZXIx',
        DeactivationTime: '1970-01-02T00:00:00.000Z',
        DEBUG_BINARY: { '1': { '255': 'MyPlayer1', player_id: '12345' } },
      },
      {
        ActorNr: 3,
        UserId: 'MyUserId0',
        Nickname: 'MyPlayer0',
        IsActive: true,
        Binary: 'RGIAAAEBRAAAAAFi/3MACU15UGxheWVyMA==',
        DEBUG_BINARY: { '1': { '255': 'MyPlayer0' } },
      },
    ])
    expect<boolean[]>([
      binary['18']?.startsWith('RAAAAAdzAAhwcm9wMUtl') ?? false,
      binary['19']?.startsWith('RGl6AAEAAAAAAAN6AANp') ?? false,
    ]).toEqual([true, true])
    expect<unknown>([
      binary['20'],
      state['CustomProperties'],
      state['DebugInfo'],
      state['ExcludedActors'],
    ]).toEqual([
      'RGJ6AAECAAJpAAAAAWkAAAAD',
      { lobby3Key: 'test1a', lobby4Key: 'test1b' },
      {
        DEBUG_PROPERTIES_18: {
          '250': ['lobby3Key', 'lobby4Key'],
          prop1Key: 'prop1Val',
          prop2Key: 'prop2Val',
          lobby4Key: 'test1b',
          lobby3Key: 'test1a',
          map_name: 'mymap',
          turn: 1,
        },
        DEBUG_EVENTS_19: {
          '0': [
            [3, 0, 'data'],
            [3, 0, 'data'],
            [3, 0, 'data'],
          ],
        },
        DEBUG_GROUPS_20: { '2': [1, 3] },
      },
      [{ UserId: 'cheat', Reason: 1 }],
    ])
  })

  test('reads back what it wrote, also without the readable members', (): void => {
    const written = GameStates.write(sample)
    const stripped = Object.fromEntries<unknown>(
      Object.entries(written).filter(
        (entry: [string, unknown]): boolean =>
          entry[0] !== 'DebugInfo' && entry[0] !== 'CustomProperties',
      ),
    )
    const full = GameStates.read(JSON.parse(JSON.stringify(written)))
    const lean = GameStates.read(JSON.parse(JSON.stringify(stripped)))

    expect<unknown>(lean).toEqual(full)
    expect<unknown>({
      ...full,
      actors: full?.actors?.map<unknown>(
        (actor: NonNullable<RoomSnapshot['actors']>[number]): unknown => [
          actor.number,
          actor.userId,
          actor.active,
          plain(actor.properties),
          actor.deactivatedAt,
        ],
      ),
      properties: plain(full?.properties ?? null),
      slices: full?.slices?.map<unknown>(
        (slice: NonNullable<RoomSnapshot['slices']>[number]): unknown => [
          slice.index,
          slice.events.map<unknown>(
            (event: (typeof slice.events)[number]): unknown => [
              event.actor,
              event.code,
              event.data?.text(),
            ],
          ),
        ],
      ),
      lobbyProperties: full?.lobbyProperties?.map<string | null>(
        (key: PhotonValue): string | null => key.text(),
      ),
    }).toEqual({
      ...sample,
      actors: [
        [
          1,
          'MyUserId1',
          false,
          { '255': 'MyPlayer1', player_id: '12345' },
          86_400_000,
        ],
        [3, 'MyUserId0', false, { '255': 'MyPlayer0' }, null],
      ],
      properties: plain(sample.properties),
      slices: [
        [
          0,
          [
            [3, 0, 'data'],
            [3, 0, 'data'],
            [3, 0, 'data'],
          ],
        ],
      ],
      lobbyProperties: ['lobby3Key', 'lobby4Key'],
    })
  })

  test('lets the old yes or no members and RoomFlags overrule each other in order', (): void => {
    expect<(number | undefined)[]>([
      GameStates.read({ RoomFlags: 8, CheckUserOnJoin: true })?.flags,
      GameStates.read({ CheckUserOnJoin: true, RoomFlags: 8 })?.flags,
      GameStates.read({ roomflags: 3, deleteCacheOnLeave: false })?.flags,
    ]).toEqual([9, 8, 1])
  })

  test('turns down groups of the wrong type and binary it cannot read', (): void => {
    const events = (
      GameStates.write(sample)['Binary'] as Record<string, string>
    )['19']

    expect<RoomSnapshot | null>(
      GameStates.read({ Binary: { '20': events } }),
    ).toBeNull()
    expect<() => unknown>((): unknown =>
      GameStates.read({ Binary: { groups: events } }),
    ).toThrow('Binary key is no byte')
    expect<() => unknown>((): unknown =>
      GameStates.read({ Binary: { '18': 'RA==' } }),
    ).toThrow()
  })
})
