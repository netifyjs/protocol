/* eslint-disable @typescript-eslint/no-extraneous-class */
import { ByteBuf } from '@netifyjs/netify'
import { ActorProperty } from '../../balancing/code/actor/index.ts'
import { RoomOptionFlag } from '../../balancing/code/room/index.ts'
import { PhotonDictionary } from '../../binary/dictionary/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { Shape } from '../../binary/shape/index.ts'
import { Protocol16 } from '../../binary/v16/index.ts'
import { type PhotonData, PhotonValue } from '../../binary/value/index.ts'
import type { CachedEvent, CacheSlice } from '../../game/cache/index.ts'
import type { ActorSnapshot, RoomSnapshot } from '../../game/snapshot/index.ts'
import { JsonValues } from '../../message/json/values/index.ts'
import type { ExcludedUser } from '../../registry/index.ts'

/**
 * Writes and reads a room the way the stock server's SerializableGameState does
 * @class
 */
export class GameStates {
  /**
   * Key of the room properties in the binary part
   */
  private static readonly PROPERTIES: string = '18'

  /**
   * Key of the cached events in the binary part
   */
  private static readonly EVENTS: string = '19'

  /**
   * Key of the interest groups in the binary part
   */
  private static readonly GROUPS: string = '20'

  /**
   * Key of the properties in an actor's binary part
   */
  private static readonly ACTOR_PROPERTIES: number = 1

  /**
   * Room option bits the old yes or no members stand for
   */
  private static readonly FLAGS: ReadonlyMap<string, number> = new Map<
    string,
    number
  >([
    ['checkuseronjoin', RoomOptionFlag.CHECK_USER_ON_JOIN],
    ['deletecacheonleave', RoomOptionFlag.DELETE_CACHE_ON_LEAVE],
    ['suppressroomevents', RoomOptionFlag.SUPPRESS_ROOM_EVENTS],
    ['publishuserid', RoomOptionFlag.PUBLISH_USER_ID],
  ])

  /**
   * A room as the JSON object a hook carries
   * @param snapshot the room
   */
  public static write(snapshot: RoomSnapshot): Record<string, unknown> {
    const properties = snapshot.properties ?? PhotonHashtable.of()
    const slices = snapshot.slices ?? []
    const groups = snapshot.groups ?? new Map<number, readonly number[]>()
    const listed = snapshot.lobbyProperties
    const flags = snapshot.flags
    const binary: Record<string, unknown> = {}
    const debug: Record<string, unknown> = {}

    if (groups.size > 0) {
      binary[GameStates.GROUPS] = GameStates.encode(GameStates.grouped(groups))
    }

    if (slices.length > 0) {
      binary[GameStates.EVENTS] = GameStates.encode(GameStates.cached(slices))
    }

    if (properties.size > 0) {
      const table = GameStates.dictionary(properties)
      binary[GameStates.PROPERTIES] = GameStates.encode(table)
      debug['DEBUG_PROPERTIES_18'] = JsonValues.write(table)
    }

    if (slices.length > 0) {
      debug['DEBUG_EVENTS_19'] = JsonValues.write(GameStates.cached(slices))
    }

    if (groups.size > 0) {
      debug['DEBUG_GROUPS_20'] = JsonValues.write(GameStates.grouped(groups))
    }

    const state: Record<string, unknown> = {
      ActorCounter: snapshot.counter,
      ActorList: (snapshot.actors ?? []).map<Record<string, unknown>>(
        (actor: ActorSnapshot): Record<string, unknown> =>
          GameStates.actor(actor),
      ),
      Binary: binary,
      CheckUserOnJoin: (flags & RoomOptionFlag.CHECK_USER_ON_JOIN) !== 0,
      CustomProperties: GameStates.custom(properties, listed),
      DeleteCacheOnLeave: (flags & RoomOptionFlag.DELETE_CACHE_ON_LEAVE) !== 0,
      EmptyRoomTTL: snapshot.emptyRoomTtl,
      IsOpen: snapshot.isOpen,
      IsVisible: snapshot.isVisible,
      LobbyId: snapshot.lobbyId,
      LobbyType: snapshot.lobbyType,
      LobbyProperties:
        listed === null
          ? null
          : listed.map<unknown>((key: PhotonValue): unknown =>
              JsonValues.write(key),
            ),
      MaxPlayers: snapshot.maxPlayers,
      PlayerTTL: snapshot.playerTtl,
      SuppressRoomEvents: (flags & RoomOptionFlag.SUPPRESS_ROOM_EVENTS) !== 0,
      Slice: snapshot.slice,
      DebugInfo: debug,
      ExcludedActors: snapshot.excluded.map<Record<string, unknown>>(
        (user: ExcludedUser): Record<string, unknown> => ({
          UserId: user.userId,
          Reason: user.reason,
        }),
      ),
      PublishUserId: (flags & RoomOptionFlag.PUBLISH_USER_ID) !== 0,
      ExpectedUsers: [...snapshot.expected],
      RoomFlags: flags,
    }

    return GameStates.filled(state)
  }

  /**
   * The room behind the State member of an answer, or null
   * @param json what the web service returned
   */
  public static read(json: unknown): RoomSnapshot | null {
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      throw new TypeError('State is no object')
    }

    const state = new Map<string, unknown>()
    let flags = 0
    for (const [name, value] of Object.entries(json)) {
      const member = name.toLowerCase()
      const bit = GameStates.FLAGS.get(member)
      state.set(member, value)

      if (member === 'roomflags') flags = GameStates.whole(value)
      if (bit !== undefined) flags = value === true ? flags | bit : flags & ~bit
    }

    const binary = GameStates.record(state.get('binary'))
    const parts = new Map<number, PhotonValue>()
    for (const [name, value] of Object.entries(binary ?? {})) {
      const key = Number(name)
      if (
        name.trim() === '' ||
        !Number.isInteger(key) ||
        key < 0 ||
        key > 255
      ) {
        throw new TypeError('Binary key is no byte')
      }

      parts.set(key, GameStates.decode(String(value)))
    }

    const grouped = parts.get(Number(GameStates.GROUPS))
    const groups = grouped === undefined ? null : GameStates.groups(grouped)
    if (grouped !== undefined && groups === null) return null

    const cached = parts.get(Number(GameStates.EVENTS))
    const stored = parts.get(Number(GameStates.PROPERTIES))
    const actors = state.get('actorlist')
    const excluded = state.get('excludedactors')
    const expected = state.get('expectedusers')
    const listed = state.get('lobbyproperties')
    const lobby = state.get('lobbyid')

    return {
      counter: GameStates.whole(state.get('actorcounter')),
      actors: Array.isArray(actors)
        ? (actors as unknown[]).map<ActorSnapshot>(
            (actor: unknown): ActorSnapshot => GameStates.seat(actor),
          )
        : null,
      properties: stored === undefined ? null : GameStates.table(stored),
      slices: cached === undefined ? null : GameStates.slices(cached),
      groups,
      emptyRoomTtl: GameStates.whole(state.get('emptyroomttl')),
      isOpen: state.get('isopen') === true,
      isVisible: state.get('isvisible') === true,
      lobbyId: typeof lobby === 'string' ? lobby : null,
      lobbyType: GameStates.whole(state.get('lobbytype')),
      lobbyProperties: Array.isArray(listed)
        ? (listed as unknown[]).map<PhotonValue>((key: unknown): PhotonValue =>
            JsonValues.read(key),
          )
        : null,
      maxPlayers: GameStates.whole(state.get('maxplayers')),
      playerTtl: GameStates.whole(state.get('playerttl')),
      slice: GameStates.whole(state.get('slice')),
      flags,
      excluded: Array.isArray(excluded)
        ? (excluded as unknown[]).map<ExcludedUser>(
            (user: unknown): ExcludedUser => GameStates.banned(user),
          )
        : [],
      expected: Array.isArray(expected)
        ? (expected as unknown[]).map<string>((user: unknown): string =>
            String(user),
          )
        : [],
    }
  }

  /**
   * An object without the members that hold null
   * @param members every member in order
   */
  private static filled(
    members: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    return Object.fromEntries<unknown>(
      Object.entries(members).filter(
        (entry: [string, unknown]): boolean => entry[1] !== null,
      ),
    )
  }

  /**
   * One seat as its JSON object
   * @param actor the seat
   */
  private static actor(actor: ActorSnapshot): Record<string, unknown> {
    const name = actor.properties.get(
      PhotonValue.byte(ActorProperty.PLAYER_NAME),
    )
    const binary =
      actor.properties.size === 0
        ? null
        : PhotonValue.dictionary(
            PhotonDictionary.of(Shape.byte(), Shape.any()).set(
              GameStates.ACTOR_PROPERTIES,
              GameStates.dictionary(actor.properties),
            ),
          )

    return GameStates.filled({
      ActorNr: actor.number,
      UserId: actor.userId,
      Nickname: name?.text() ?? '',
      IsActive: actor.active ? true : null,
      Binary: binary === null ? null : GameStates.encode(binary),
      DeactivationTime:
        actor.deactivatedAt === null
          ? null
          : new Date(actor.deactivatedAt).toISOString(),
      DEBUG_BINARY: binary === null ? null : JsonValues.write(binary),
    })
  }

  /**
   * One seat out of its JSON object
   * @param json a member of the actor list
   */
  private static seat(json: unknown): ActorSnapshot {
    const members = new Map<string, unknown>(
      Object.entries(GameStates.record(json) ?? {}).map<[string, unknown]>(
        (entry: [string, unknown]): [string, unknown] => [
          entry[0].toLowerCase(),
          entry[1],
        ],
      ),
    )
    const binary = members.get('binary')
    const left = members.get('deactivationtime')
    const time = typeof left === 'string' ? Date.parse(left) : Number.NaN
    const userId = members.get('userid')

    return {
      number: GameStates.whole(members.get('actornr')),
      userId: typeof userId === 'string' ? userId : '',
      active: false,
      properties:
        typeof binary === 'string' && binary !== ''
          ? GameStates.owned(GameStates.decode(binary))
          : PhotonHashtable.of(),
      deactivatedAt: Number.isNaN(time) ? null : time,
    }
  }

  /**
   * A kept out user out of its JSON object
   * @param json a member of the excluded list
   */
  private static banned(json: unknown): ExcludedUser {
    const members = GameStates.record(json) ?? {}
    const userId = members['UserId']

    return {
      userId: typeof userId === 'string' ? userId : '',
      reason: GameStates.whole(members['Reason']),
    }
  }

  /**
   * The properties lobbies show, by name, or null
   * @param properties every saved property
   * @param listed property keys lobbies show, or null
   */
  private static custom(
    properties: PhotonHashtable,
    listed: readonly PhotonValue[] | null,
  ): Record<string, unknown> {
    const custom: Record<string, unknown> = {}

    for (const key of listed ?? []) {
      const name = key.text()
      const value = properties.get(key)
      if (name !== null && value !== null) {
        custom[name] = JsonValues.write(value)
      }
    }

    return custom
  }

  /**
   * A table as the untyped dictionary .NET saves
   * @param table properties of a room or an actor
   */
  private static dictionary(table: PhotonHashtable): PhotonValue {
    const dictionary = PhotonDictionary.of(Shape.any(), Shape.any())
    for (const [key, value] of table.entries()) {
      dictionary.set(key, value)
    }

    return PhotonValue.dictionary(dictionary)
  }

  /**
   * Cached events as .NET saves them, lists of actor, code and content by slice
   * @param slices slices that hold events
   */
  private static cached(slices: readonly CacheSlice[]): PhotonValue {
    const dictionary = PhotonDictionary.of(
      Shape.int(),
      Shape.array(Shape.any()),
    )

    for (const slice of slices) {
      dictionary.set(
        slice.index,
        slice.events.map<PhotonValue>((event: CachedEvent): PhotonValue =>
          PhotonValue.objects([
            PhotonValue.int(event.actor),
            PhotonValue.byte(event.code),
            event.data ?? PhotonValue.null(),
          ]),
        ),
      )
    }

    return PhotonValue.dictionary(dictionary)
  }

  /**
   * Interest groups as .NET saves them, actor numbers by group
   * @param groups actor numbers by interest group
   */
  private static grouped(
    groups: ReadonlyMap<number, readonly number[]>,
  ): PhotonValue {
    const dictionary = PhotonDictionary.of(
      Shape.byte(),
      Shape.array(Shape.any()),
    )

    for (const [group, actors] of groups) {
      dictionary.set(
        group,
        actors.map<PhotonValue>((actor: number): PhotonValue =>
          PhotonValue.int(actor),
        ),
      )
    }

    return PhotonValue.dictionary(dictionary)
  }

  /**
   * A saved table of any kind as a hashtable
   * @param value a hashtable or a dictionary
   */
  private static table(value: PhotonValue): PhotonHashtable {
    const table = value.table()
    if (table !== null) return table

    const copy = PhotonHashtable.of()
    if (value.kind !== Kind.DICTIONARY) return copy

    const dictionary = value.data as PhotonDictionary
    for (const [key, held] of dictionary.entries()) {
      copy.set(
        GameStates.typed(dictionary.key, key),
        GameStates.typed(dictionary.value, held),
      )
    }

    return copy
  }

  /**
   * The properties in an actor's binary part
   * @param value what the binary part held
   */
  private static owned(value: PhotonValue): PhotonHashtable {
    const table = GameStates.table(value)
    const properties = table.get(PhotonValue.byte(GameStates.ACTOR_PROPERTIES))

    return properties === null
      ? PhotonHashtable.of()
      : GameStates.table(properties)
  }

  /**
   * Cache slices out of their saved form
   * @param value what the binary part held
   */
  private static slices(value: PhotonValue): readonly CacheSlice[] {
    const slices: CacheSlice[] = []

    for (const [key, events] of GameStates.table(value).entries()) {
      slices.push({
        index: GameStates.whole(JsonValues.write(key)),
        events: GameStates.list(events).map<CachedEvent>(
          (event: PhotonValue): CachedEvent => {
            const parts = GameStates.list(event)
            const data = parts[2] ?? PhotonValue.null()

            return {
              actor: GameStates.whole(parts[0]?.integer()),
              code: GameStates.whole(parts[1]?.integer()) & 0xff,
              data: data.kind === Kind.NULL ? null : data,
            }
          },
        ),
      })
    }

    return slices
  }

  /**
   * Actor numbers by interest group out of their saved form, or null
   * @param value what the binary part held
   */
  private static groups(
    value: PhotonValue,
  ): ReadonlyMap<number, readonly number[]> | null {
    const fits =
      value.kind === Kind.DICTIONARY &&
      value.shape.key?.kind === Kind.BYTE &&
      value.shape.value?.kind === Kind.ARRAY &&
      value.shape.value.element?.kind === Kind.ANY
    if (!fits) return null

    const groups = new Map<number, readonly number[]>()
    for (const [key, actors] of GameStates.table(value).entries()) {
      groups.set(
        GameStates.whole(key.integer()),
        GameStates.list(actors).map<number>((actor: PhotonValue): number =>
          GameStates.whole(actor.integer()),
        ),
      )
    }

    return groups
  }

  /**
   * The items of an array as typed values
   * @param value an array of any kind
   */
  private static list(value: PhotonValue): readonly PhotonValue[] {
    const element = value.shape.element ?? Shape.any()

    return (value.items() ?? []).map<PhotonValue>(
      (item: PhotonData): PhotonValue => GameStates.typed(element, item),
    )
  }

  /**
   * Data with its type attached
   * @param shape declared type of the data
   * @param data a bare value, or a typed one on an untyped side
   */
  private static typed(shape: Shape, data: PhotonData): PhotonValue {
    return data instanceof PhotonValue ? data : PhotonValue.of(shape, data)
  }

  /**
   * A JSON object, or null
   * @param json anything JSON can hold
   */
  private static record(json: unknown): Record<string, unknown> | null {
    return typeof json === 'object' && json !== null && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : null
  }

  /**
   * A whole number, 0 if the member is missing
   * @param value a JSON member
   */
  private static whole(value: unknown): number {
    if (value === undefined || value === null) return 0

    const number = typeof value === 'string' ? Number(value) : value
    if (typeof number !== 'number' || !Number.isInteger(number)) {
      throw new TypeError('Number is not whole')
    }

    return number
  }

  /**
   * A value in GpBinary 1.6 as Base64
   * @param value what to save
   */
  private static encode(value: PhotonValue): string {
    const buffer = ByteBuf.allocate(256)
    new Protocol16().writeValue(value, buffer)

    return Buffer.from(buffer.readBytes(buffer.readableBytes)).toString(
      'base64',
    )
  }

  /**
   * The value behind Base64 of GpBinary 1.6
   * @param text what was saved
   */
  private static decode(text: string): PhotonValue {
    return new Protocol16().readValue(ByteBuf.wrap(Buffer.from(text, 'base64')))
  }
}
