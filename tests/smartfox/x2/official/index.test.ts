import { afterAll, describe, expect, test } from 'bun:test'

import {
  HttpObjectAggregator,
  HttpServerCodec,
  ServerBootstrap,
  WebSocketServerProtocolHandler,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'
import * as SFS2X from 'sfs2x-api'

import { PacketDispatcher, type Session } from '../../../../src/index.ts'
import {
  type ExtensionRequest,
  ExtensionResponse,
  type Member,
  SmartFox2X,
  type SmartFox2XCodec,
  WebSocketBridge,
  Zones,
  extension,
} from '../../../../src/smartfox/x2/index.ts'
import { OfficialClient } from '../../../fixtures/official/index.ts'

/**
 * The game's own code
 * @class
 */
class EchoExtension {
  /**
   * Sends a request's parameters straight back
   * @param session the connection
   * @param packet what the client sent
   */
  @extension('echo')
  public echo(session: Session<Member>, packet: ExtensionRequest): void {
    session.send(ExtensionResponse.of('echo', packet.params))
  }
}

const protocol = SmartFox2X.server()
const zones = Zones.of(protocol, {
  /**
   * The one zone under test
   */
  game: {
    /**
     * A chat room and a two player game
     */
    rooms: [
      {
        /**
         * Shown in the room list
         */
        name: 'Lobby',
      },
      {
        /**
         * Shown in the room list
         */
        name: 'Arena',
        /**
         * Two players
         */
        maxUsers: 2,
        /**
         * A few spectators
         */
        maxSpectators: 5,
        /**
         * Players get seat numbers
         */
        game: true,
      },
    ],
    /**
     * Head counts go out at once
     */
    userCountInterval: 0,
    /**
     * Lost players on plain sockets have half a minute to come back
     */
    reconnectionSeconds: 30,
    /**
     * Buddy lists with the usual settings
     */
    buddies: {},
  },
})
const dispatcher = zones
  .serve(PacketDispatcher.of<Member>())
  .add<EchoExtension>(new EchoExtension())

const server: ServerChannel = await new ServerBootstrap()
  .childHandler((channel: Channel): void => {
    channel.pipeline
      .addLast<HttpServerCodec>('http', new HttpServerCodec())
      .addLast<HttpObjectAggregator>('body', new HttpObjectAggregator(65_536))
      .addLast<WebSocketServerProtocolHandler>(
        'websocket',
        new WebSocketServerProtocolHandler(WebSocketBridge.path),
      )
      .addLast<WebSocketBridge>(
        'bridge',
        new WebSocketBridge((upgraded: Channel): void => {
          upgraded.pipeline
            .addLast<SmartFox2XCodec>('smartfox', protocol.codec())
            .addLast<PacketDispatcher<Member>>('game', dispatcher)
        }),
      )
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

const alice = await OfficialClient.named(server.port, 'alice')
const bob = await OfficialClient.named(server.port, 'bob')

afterAll(async (): Promise<void> => {
  await zones.shutdown()
  await server.close()
})

describe('SmartFoxServer 2X with the official JavaScript client', (): void => {
  test('logs in, joins a room, chats and turns away other paths', async (): Promise<void> => {
    expect<string[]>(
      alice.sfs.roomManager
        .getRoomList()
        .map((room: SFS2X.SFSRoom): string => room.name),
    ).toEqual(['Lobby', 'Arena'])

    await alice.ask(
      new SFS2X.JoinRoomRequest('Lobby'),
      SFS2X.SFSEvent.ROOM_JOIN,
    )
    const joined = await bob.ask(
      new SFS2X.JoinRoomRequest('Lobby'),
      SFS2X.SFSEvent.ROOM_JOIN,
    )
    const entered = await alice.next(SFS2X.SFSEvent.USER_ENTER_ROOM)
    expect<(string | undefined)[]>([
      ...(joined.room?.getUserList() ?? []).map(
        (user: SFS2X.SFSUser): string => user.name,
      ),
      entered.user?.name,
    ]).toEqual(['alice', 'bob', 'bob'])

    alice.send(new SFS2X.PublicMessageRequest('hello'))
    const heard = await bob.next(SFS2X.SFSEvent.PUBLIC_MESSAGE)
    expect<(string | undefined)[]>([heard.sender?.name, heard.message]).toEqual(
      ['alice', 'hello'],
    )

    bob.send(new SFS2X.PrivateMessageRequest('psst', alice.sfs.mySelf.id))
    const whispered = await alice.next(SFS2X.SFSEvent.PRIVATE_MESSAGE)
    expect<(string | undefined)[]>([
      whispered.sender?.name,
      whispered.message,
    ]).toEqual(['bob', 'psst'])

    const failed = await alice.ask(
      new SFS2X.JoinRoomRequest('Nowhere'),
      SFS2X.SFSEvent.ROOM_JOIN_ERROR,
    )
    const missing = await fetch(
      `http://127.0.0.1:${String(server.port)}/nothing`,
    )
    expect<(number | undefined)[]>([failed.errorCode, missing.status]).toEqual([
      22, 404,
    ])
  })

  test('shares user and room variables and answers extensions', async (): Promise<void> => {
    alice.send(
      new SFS2X.SetUserVariablesRequest([
        new SFS2X.SFSUserVariable('score', 42),
      ]),
    )
    const scored = await bob.next(SFS2X.SFSEvent.USER_VARIABLES_UPDATE)
    expect<unknown>(scored.user?.getVariable('score').value).toBe(42)

    alice.send(
      new SFS2X.SetRoomVariablesRequest([
        new SFS2X.SFSRoomVariable('map', 'forest'),
      ]),
    )
    const mapped = await bob.next(SFS2X.SFSEvent.ROOM_VARIABLES_UPDATE)
    expect<unknown>(mapped.room?.getVariable('map').value).toBe('forest')

    const params = new SFS2X.SFSObject()
    params.putInt('n', 7)
    params.putUtfString('long', 'x'.repeat(2000))
    const echoed = await alice.ask(
      new SFS2X.ExtensionRequest('echo', params),
      SFS2X.SFSEvent.EXTENSION_RESPONSE,
    )
    expect<unknown[]>([
      echoed.cmd,
      echoed.params?.getInt('n'),
      echoed.params?.getUtfString('long').length,
    ]).toEqual(['echo', 7, 2000])
  })

  test('creates, finds and switches seats in rooms', async (): Promise<void> => {
    const settings = new SFS2X.RoomSettings('Den')
    settings.maxUsers = 4
    alice.send(new SFS2X.CreateRoomRequest(settings, true))

    const added = await bob.next(SFS2X.SFSEvent.ROOM_ADD)
    const moved = await alice.next(SFS2X.SFSEvent.ROOM_JOIN)
    expect<(string | undefined)[]>([
      added.room?.name,
      moved.room?.name,
    ]).toEqual(['Den', 'Den'])

    const found = await bob.ask(
      new SFS2X.FindRoomsRequest(
        new SFS2X.MatchExpression(
          SFS2X.RoomProperties.NAME,
          SFS2X.StringMatch.STARTS_WITH,
          'D',
        ),
      ),
      SFS2X.SFSEvent.ROOM_FIND_RESULT,
    )
    expect<string[]>(
      (found.rooms ?? []).map((room: SFS2X.SFSRoom): string => room.name),
    ).toEqual(['Den'])

    const seated = await bob.ask(
      new SFS2X.JoinRoomRequest('Arena', undefined, -1),
      SFS2X.SFSEvent.ROOM_JOIN,
    )
    const arena = seated.room
    if (arena === undefined) throw new Error('Room is missing')

    expect<number>(bob.sfs.mySelf.getPlayerId(arena)).toBe(1)

    await bob.ask(
      new SFS2X.PlayerToSpectatorRequest(arena),
      SFS2X.SFSEvent.PLAYER_TO_SPECTATOR,
    )
    expect<boolean>(bob.sfs.mySelf.isSpectatorInRoom(arena)).toBe(true)
  })

  test('keeps buddy lists and measures lag', async (): Promise<void> => {
    await alice.ask(
      new SFS2X.InitBuddyListRequest(),
      SFS2X.SFSBuddyEvent.BUDDY_LIST_INIT,
    )
    await bob.ask(
      new SFS2X.InitBuddyListRequest(),
      SFS2X.SFSBuddyEvent.BUDDY_LIST_INIT,
    )

    const added = await alice.ask(
      new SFS2X.AddBuddyRequest('bob'),
      SFS2X.SFSBuddyEvent.BUDDY_ADD,
    )
    const mirrored = await bob.next(SFS2X.SFSBuddyEvent.BUDDY_ADD)
    expect<unknown[]>([
      added.buddy?.name,
      added.buddy?.isOnline,
      mirrored.buddy?.name,
      mirrored.buddy?.isTemp,
    ]).toEqual(['bob', true, 'alice', true])

    alice.send(
      new SFS2X.BuddyMessageRequest(
        'hi',
        alice.sfs.buddyManager.getBuddyByName('bob'),
      ),
    )
    expect<string | undefined>(
      (await bob.next(SFS2X.SFSBuddyEvent.BUDDY_MESSAGE)).message,
    ).toBe('hi')

    alice.sfs.enableLagMonitor(true, 1, 1)
    expect<string>(
      typeof (await alice.next(SFS2X.SFSEvent.PING_PONG)).lagValue,
    ).toBe('number')
    alice.sfs.enableLagMonitor(false)

    bob.sfs.disconnect()
    const left = await alice.next(SFS2X.SFSBuddyEvent.BUDDY_ONLINE_STATE_CHANGE)
    expect<unknown[]>([left.buddy?.name, left.buddy?.isOnline]).toEqual([
      'bob',
      false,
    ])

    alice.sfs.disconnect()
  })
})
