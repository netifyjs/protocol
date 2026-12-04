import { describe, expect, test } from 'bun:test'

import {
  IdleStateHandler,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  AddBuddyRequest,
  AdminMessage,
  BecamePlayer,
  BecomePlayerRequest,
  BuddyAdded,
  BuddyList,
  BuddyUpdate,
  CreateRoomRefused,
  CreateRoomRequest,
  JoinAccepted,
  JoinRefused,
  JoinRoomRequest,
  LeaveRoomRequest,
  LoadBuddiesRequest,
  LoginAccepted,
  type LoginAttempt,
  LoginRefused,
  LoginRequest,
  LoginVerdict,
  PublicMessage,
  PublicMessageRequest,
  RandomKey,
  RandomKeyRequest,
  RoomAdded,
  RoomDeleted,
  RoomLeft,
  RoomVariablesRequest,
  RoomVariablesUpdate,
  RoundTripReply,
  RoundTripRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  UserCount,
  UserEntered,
  UserLeft,
  type Zone,
  type ZoneOptions,
  Zones,
} from '../../../../src/smartfox/pro/index.ts'
import { Player } from '../../../fixtures/player/index.ts'

/**
 * Keeps the errors clients cause by hanging up mid-send
 * @class
 */
class Faults extends InboundHandlerAdapter {
  /**
   * Messages of the errors that reached the end of a pipeline
   */
  public readonly errors: string[] = []

  /**
   * Keeps one error
   * @param context the connection
   * @param error what went wrong
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): void {
    this.errors.push(error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * A zone and the server in front of it
 */
type Host = {
  /**
   * The zone under test
   */
  readonly zone: Zone

  /**
   * The listening server
   */
  readonly server: ServerChannel
}

/**
 * Starts a game zone and a chat zone on a free local port
 * @param options how the zone is set up
 * @param idle quiet time before a hang up in ms, 0 for never
 */
const host = async (options: ZoneOptions = {}, idle = 0): Promise<Host> => {
  const protocol = SmartFoxPro.server()
  const zones = Zones.of(protocol, {
    game: { kickDelay: 10, ...options },
    chat: {},
  })
  const zone = zones.get('game')
  const dispatcher = zones.serve(PacketDispatcher.of<User>())
  const faults = new Faults()

  const server = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      channel.pipeline
        .addLast<IdleStateHandler>(
          'idle',
          new IdleStateHandler({
            /**
             * Quiet time before a hang up
             */
            readerIdle: idle,
          }),
        )
        .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
        .addLast<PacketDispatcher<User>>('zone', dispatcher)
        .addLast<Faults>('faults', faults)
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

  return { zone, server }
}

describe('Zone', (): void => {
  test('checks hashed passwords, names guests and keeps out wrong zones, taken names and bans', async (): Promise<void> => {
    const { zone, server } = await host({
      /**
       * Lets in whoever knows the password
       * @param attempt what the client sent
       */
      authenticator: (attempt: LoginAttempt): LoginVerdict =>
        attempt.matches('secret')
          ? LoginVerdict.accept(attempt.name, attempt.name === 'ann')
          : LoginVerdict.refuse('Password is wrong'),
    })
    await zone.bans.add('bob')

    const ann = await Player.connect(server.port)
    ann.send(RandomKeyRequest.of())
    const { key } = await ann.next<RandomKey>(RandomKey)
    const hash = new Bun.CryptoHasher('md5')
      .update(`${key}secret`)
      .digest('hex')

    ann.send(LoginRequest.of('other', 'ann', hash))
    ann.send(LoginRequest.of('game', 'ann', 'secret'))
    ann.send(LoginRequest.of('game', 'ann', hash))
    expect<LoginRefused[]>([
      await ann.next<LoginRefused>(LoginRefused),
      await ann.next<LoginRefused>(LoginRefused),
    ]).toEqual([
      LoginRefused.of('Zone is missing'),
      LoginRefused.of('Password is wrong'),
    ])
    expect<LoginAccepted>(await ann.next<LoginAccepted>(LoginAccepted)).toEqual(
      LoginAccepted.of(1, 'ann', true),
    )

    const other = await Player.connect(server.port)
    other.send(LoginRequest.of('game', 'ANN', 'secret'))
    other.send(LoginRequest.of('game', 'bob', 'secret'))
    expect<LoginRefused[]>([
      await other.next<LoginRefused>(LoginRefused),
      await other.next<LoginRefused>(LoginRefused),
    ]).toEqual([
      LoginRefused.of('Name is taken'),
      LoginRefused.of('You are banned'),
    ])

    other.send(LoginRequest.of('chat', 'ann'))
    expect<LoginAccepted>(
      await other.next<LoginAccepted>(LoginAccepted),
    ).toEqual(LoginAccepted.of(2, 'ann', false))

    const guest = await Player.connect(server.port)
    guest.send(LoginRequest.of('chat', ''))
    expect<string>((await guest.next<LoginAccepted>(LoginAccepted)).name).toBe(
      'guest_1',
    )

    await Promise.all([ann.quit(), other.quit(), guest.quit()])
    await server.close()
  })

  test('runs rooms from first join to the last player leaving', async (): Promise<void> => {
    const { zone, server } = await host({
      rooms: [{ name: 'Lobby', maxUsers: 2 }],
      limits: { roomsPerUser: 1 },
      messages: { roomFull: 'Try another room' },
    })
    const [lobby] = [...zone.rooms.values()]
    if (lobby === undefined) throw new Error('Lobby is missing')

    const ann = await Player.named(server.port, 'ann')
    const bob = await Player.named(server.port, 'bob')
    const cat = await Player.named(server.port, 'cat')

    ann.send(JoinRoomRequest.of(-1, lobby.id, '', false, false, -1))
    await ann.next<JoinAccepted>(JoinAccepted)
    bob.send(JoinRoomRequest.of(-1, lobby.id, '', false, false, -1))
    cat.send(JoinRoomRequest.of(-1, lobby.id, '', false, false, -1))

    const joined = await bob.next<JoinAccepted>(JoinAccepted)
    expect<string[]>(
      joined.users.map<string>((user: User): string => user.name),
    ).toEqual(['ann', 'bob'])
    expect<string>((await ann.next<UserEntered>(UserEntered)).user.name).toBe(
      'bob',
    )
    expect<JoinRefused>(await cat.next<JoinRefused>(JoinRefused)).toEqual(
      JoinRefused.of('Try another room'),
    )
    await cat.next<UserCount>(UserCount)
    expect<UserCount>(await cat.next<UserCount>(UserCount)).toEqual(
      UserCount.of(lobby.id, 2, 0),
    )

    bob.send(
      CreateRoomRequest.of(lobby.id, {
        name: 'Duel',
        password: 'pw',
        maxUsers: 2,
        maxSpectators: 1,
        game: true,
        exit: true,
        spectator: false,
        count: null,
        extension: null,
        variables: [
          { name: 'map', value: 'ice', locked: true, persistent: false },
        ],
      }),
    )
    const duel = (await cat.next<RoomAdded>(RoomAdded)).room
    expect<[string, boolean, boolean]>([
      duel.name,
      duel.game,
      duel.locked,
    ]).toEqual(['Duel', true, true])
    expect<number>((await bob.next<JoinAccepted>(JoinAccepted)).playerId).toBe(
      1,
    )
    expect<UserLeft>(await ann.next<UserLeft>(UserLeft)).toEqual(
      UserLeft.of(lobby.id, 2),
    )

    bob.send(
      CreateRoomRequest.of(duel.id, {
        name: 'Rematch',
        password: '',
        maxUsers: 2,
        maxSpectators: 0,
        game: false,
        exit: false,
        spectator: false,
        count: null,
        extension: null,
        variables: [],
      }),
    )
    expect<CreateRoomRefused>(
      await bob.next<CreateRoomRefused>(CreateRoomRefused),
    ).toEqual(CreateRoomRefused.of('Too many rooms'))

    cat.send(JoinRoomRequest.of(-1, duel.id, 'no', true, false, -1))
    cat.send(JoinRoomRequest.of(-1, duel.id, 'pw', true, false, -1))
    expect<JoinRefused>(await cat.next<JoinRefused>(JoinRefused)).toEqual(
      JoinRefused.of('Password is wrong'),
    )
    expect<number>((await cat.next<JoinAccepted>(JoinAccepted)).playerId).toBe(
      -1,
    )

    cat.send(
      RoomVariablesRequest.of(
        duel.id,
        [{ name: 'map', value: 'lava', locked: false, persistent: false }],
        true,
      ),
    )
    cat.send(BecomePlayerRequest.of(duel.id))
    expect<BecamePlayer>(await cat.next<BecamePlayer>(BecamePlayer)).toEqual(
      BecamePlayer.of(duel.id, 2, null),
    )
    expect<unknown>(zone.rooms.get(duel.id)?.variables.get('map')).toBe('ice')

    await bob.quit()
    expect<UserLeft>(await cat.next<UserLeft>(UserLeft)).toEqual(
      UserLeft.of(duel.id, 2),
    )
    expect<[string, unknown][]>([
      ...(await cat.next<RoomVariablesUpdate>(RoomVariablesUpdate)).variables,
    ]).toEqual([['map', null]])

    cat.send(LeaveRoomRequest.of(duel.id))
    expect<RoomLeft>(await cat.next<RoomLeft>(RoomLeft)).toEqual(
      RoomLeft.of(duel.id),
    )
    expect<RoomDeleted>(await ann.next<RoomDeleted>(RoomDeleted)).toEqual(
      RoomDeleted.of(duel.id),
    )
    expect<number[]>([...zone.rooms.keys()]).toEqual([lobby.id])

    await Promise.all([ann.quit(), cat.quit()])
    await server.close()
  })

  test('gives a user in two game rooms a seat in each', async (): Promise<void> => {
    const { zone, server } = await host({
      rooms: [
        { name: 'First', maxUsers: 4, game: true },
        { name: 'Second', maxUsers: 4, game: true, maxSpectators: 1 },
      ],
    })
    const [first, second] = [...zone.rooms.values()]
    if (first === undefined || second === undefined) {
      throw new Error('Rooms are missing')
    }

    const ann = await Player.named(server.port, 'ann')
    const bob = await Player.named(server.port, 'bob')

    ann.send(JoinRoomRequest.of(-1, first.id, '', false, false, -1))
    await ann.next<JoinAccepted>(JoinAccepted)
    bob.send(JoinRoomRequest.of(-1, first.id, '', false, false, -1))
    bob.send(JoinRoomRequest.of(-1, second.id, '', true, false, -1))

    expect<number[]>([
      (await bob.next<JoinAccepted>(JoinAccepted)).playerId,
      (await bob.next<JoinAccepted>(JoinAccepted)).playerId,
    ]).toEqual([2, -1])
    expect<[number | undefined, boolean | undefined][]>([
      [first.users.get(2)?.playerId, first.users.get(2)?.spectator],
      [second.users.get(2)?.playerId, second.users.get(2)?.spectator],
    ]).toEqual([
      [2, false],
      [-1, true],
    ])

    await Promise.all([ann.quit(), bob.quit()])
    await server.close()
  })

  test('drops long chat lines, masks listed words, then warns and bans a user who floods', async (): Promise<void> => {
    const { zone, server } = await host({
      rooms: [{ name: 'Lobby', maxUsers: 10 }],
      limits: { messageLength: 7 },
      filter: { words: ['darn'], punish: false },
      flood: {
        /**
         * Long enough for every line to count as fast
         */
        gap: 60_000,
        /**
         * No fast lines allowed
         */
        tolerance: 0,
        /**
         * One warning, then out
         */
        warnings: 1,
        /**
         * The first kick is a ban
         */
        banAfter: 0,
      },
    })

    const ann = await Player.named(server.port, 'ann')
    const bob = await Player.named(server.port, 'bob')
    for (const player of [ann, bob]) {
      player.send(JoinRoomRequest.of(-1, 1, '', false, false, -1))
      await player.next<JoinAccepted>(JoinAccepted)
    }

    bob.send(PublicMessageRequest.of(1, 'Too long'))
    ann.send(PublicMessageRequest.of(1, 'Darn it'))
    ann.send(PublicMessageRequest.of(1, 'two'))
    ann.send(PublicMessageRequest.of(1, 'three'))

    expect<PublicMessage>(await bob.next<PublicMessage>(PublicMessage)).toEqual(
      PublicMessage.of(1, 1, '**** it'),
    )
    expect<string[]>([
      (await ann.next<AdminMessage>(AdminMessage)).text,
      (await ann.next<AdminMessage>(AdminMessage)).text,
    ]).toEqual(['No flooding allowed!)', 'Banned for flooding'])
    await ann.gone
    expect<UserLeft>(await bob.next<UserLeft>(UserLeft)).toEqual(
      UserLeft.of(1, 1),
    )
    expect<number>(zone.users.size).toBe(1)

    const back = await Player.connect(server.port)
    back.send(LoginRequest.of('game', 'ann'))
    expect<LoginRefused>(await back.next<LoginRefused>(LoginRefused)).toEqual(
      LoginRefused.of('You are banned'),
    )

    await Promise.all([bob.quit(), back.quit()])
    await server.close()
  })

  test('keeps buddy lists across logins and says who is online', async (): Promise<void> => {
    const { server } = await host()

    const ann = await Player.named(server.port, 'ann')
    const bob = await Player.named(server.port, 'bob')

    ann.send(AddBuddyRequest.of('bob'))
    const added = (await ann.next<BuddyAdded>(BuddyAdded)).buddy
    expect<[number, string, boolean]>([
      added.id,
      added.name,
      added.online,
    ]).toEqual([2, 'bob', true])

    await bob.quit()
    expect<boolean | undefined>(
      (await ann.next<BuddyUpdate>(BuddyUpdate)).buddy?.online,
    ).toBe(false)

    const back = await Player.named(server.port, 'bob')
    expect<number | undefined>(
      (await ann.next<BuddyUpdate>(BuddyUpdate)).buddy?.id,
    ).toBe(3)

    await ann.quit()
    const again = await Player.named(server.port, 'ann')
    again.send(LoadBuddiesRequest.of())
    expect<string[]>(
      (await again.next<BuddyList>(BuddyList)).buddies.map<string>(
        (buddy: { readonly name: string }): string => buddy.name,
      ),
    ).toEqual(['bob'])

    await Promise.all([back.quit(), again.quit()])
    await server.close()
  })

  test('hangs up on a connection that goes quiet', async (): Promise<void> => {
    const { zone, server } = await host({}, 40)

    const ann = await Player.named(server.port, 'ann')
    ann.send(RoundTripRequest.of())
    await ann.next<RoundTripReply>(RoundTripReply)

    await ann.gone
    expect<number>(zone.users.size).toBe(0)

    await server.close()
  })
})
