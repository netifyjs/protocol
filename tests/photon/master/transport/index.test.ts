import { afterAll, describe, expect, test } from 'bun:test'

import { InboundHandlerAdapter, type HandlerContext } from '@netifyjs/netify'

import {
  AuthenticateOnceRequest,
  AuthenticateOnceResponse,
  AuthenticateRequest,
  AuthenticateResponse,
  CreateGameRequest,
  CreateGameResponse,
  Credentials,
  ErrorCode,
  GameListEvent,
  GameProperty,
  JoinGameRequest,
  JoinGameResponse,
  JoinLobbyRequest,
  JoinLobbyResponse,
  JoinMode,
  JoinRandomGameRequest,
  JoinRandomGameResponse,
  ParameterCode,
  RoomOptions,
  ServerRole,
} from '../../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
} from '../../../../src/photon/binary/index.ts'
import { EncryptionMode } from '../../../../src/photon/crypto/mode/index.ts'
import { ConnectionProtocol } from '../../../../src/photon/crypto/protocol/index.ts'
import { OperationResponse } from '../../../../src/photon/binary/response/index.ts'
import { EnetPeer } from '../../../../src/photon/enet/peer/index.ts'
import { Envelope } from '../../../../src/photon/envelope/index.ts'
import { PhotonPeer } from '../../../../src/photon/message/peer/index.ts'
import {
  Subprotocol,
  type SubprotocolName,
} from '../../../../src/photon/websocket/subprotocol/index.ts'
import {
  desk,
  enter,
  listed,
  outcome,
  stage,
  strike,
  token,
} from '../../../fixtures/capital/index.ts'
import { Lobbyist } from '../../../fixtures/lobbyist/index.ts'

/**
 * Keeps the parameters of every response before the codec drops them
 * @class
 */
class Tap extends InboundHandlerAdapter {
  /**
   * Address and node id of each response so far
   */
  public readonly targets: unknown[][]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.targets = []
  }

  /**
   * Notes a response and passes it on
   * @param context the connection
   * @param message whatever the message layer read
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (
      message instanceof Envelope &&
      message.message instanceof OperationResponse
    ) {
      const parameters = message.message.parameters

      this.targets.push([
        parameters.get(ParameterCode.ADDRESS)?.text() ?? null,
        parameters.get(ParameterCode.NODE_ID)?.data ?? null,
      ])
    }

    return context.fireChannelRead(message)
  }
}

afterAll(strike)

describe('Photon Master Server transports', (): void => {
  test('serves UDP clients and WebSocket clients in every serialisation', async (): Promise<void> => {
    const { games, udp, web, secure } = await stage()
    const host = await Lobbyist.beam(udp, ServerRole.MASTER)

    /**
     * Logs in, joins the lobby, reads the list and joins the listed game
     * @param client a connected client
     * @param userId who to log in as
     */
    const visit = async (
      client: Lobbyist,
      userId: string,
    ): Promise<unknown[]> => {
      const login = await client.ask<AuthenticateResponse>(
        AuthenticateRequest.token(token(userId)),
        AuthenticateResponse,
      )
      const lobby = await client.ask<JoinLobbyResponse>(
        JoinLobbyRequest.of(),
        JoinLobbyResponse,
      )
      const list = await client.next<GameListEvent>(GameListEvent)
      const joined = await client.ask<JoinGameResponse>(
        JoinGameRequest.master('den'),
        JoinGameResponse,
      )
      await client.quit()

      return [
        login.returnCode,
        login.grant?.userId,
        lobby.returnCode,
        listed(list, 'den'),
        joined.returnCode,
        joined.address,
      ]
    }

    const login = await host.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token('host')),
      AuthenticateResponse,
    )
    const created = await host.ask<CreateGameResponse>(
      CreateGameRequest.master('den'),
      CreateGameResponse,
    )
    games.report('den', { newUsers: ['host'], maxPlayers: 8 })

    const visits = [
      await visit(
        await Lobbyist.browse(web, ServerRole.MASTER, {
          /**
           * What the frames carry
           */
          protocol: Subprotocol.GP_BINARY_V16,
        }),
        'old',
      ),
      await visit(await Lobbyist.browse(web, ServerRole.MASTER), 'binary'),
      await visit(
        await Lobbyist.browse(web, ServerRole.MASTER, {
          /**
           * What the frames carry
           */
          protocol: Subprotocol.JSON,
        }),
        'json',
      ),
      await visit(
        await Lobbyist.browse(secure, ServerRole.MASTER, {}, true),
        'sealed',
      ),
    ]

    /**
     * What every WebSocket client sees of the game
     * @param userId who logged in
     * @param address where the client is sent
     * @param players the host plus everyone on the way in
     */
    const seen = (
      userId: string,
      address: string,
      players: number,
    ): unknown[] => [
      ErrorCode.OK,
      userId,
      ErrorCode.OK,
      {
        [GameProperty.PLAYER_COUNT]: players,
        [GameProperty.MAX_PLAYERS]: 8,
        [GameProperty.IS_OPEN]: true,
      },
      ErrorCode.OK,
      address,
    ]

    expect<unknown[]>([
      [login.returnCode, created.returnCode, created.address],
      visits,
    ]).toEqual([
      [ErrorCode.OK, ErrorCode.OK, '127.0.0.1:5056'],
      [
        seen('old', 'ws://127.0.0.1:9091', 1),
        seen('binary', 'ws://127.0.0.1:9091', 2),
        seen('json', 'ws://127.0.0.1:9091', 3),
        seen('sealed', 'wss://games.example:19091', 4),
      ],
    ])

    await host.quit()
  })

  test('serves binary and JSON clients over TLS', async (): Promise<void> => {
    const { games, sealed } = await stage()

    /**
     * Logs in over TLS, joins the lobby, creates a game and joins it again
     * @param protocol what the frames carry
     * @param userId who to log in as
     */
    const visit = async (
      protocol: SubprotocolName,
      userId: string,
    ): Promise<unknown[]> => {
      const client = await Lobbyist.browse(
        sealed,
        ServerRole.MASTER,
        {
          /**
           * What the frames carry
           */
          protocol,
        },
        true,
        null,
        true,
      )
      const login = await client.ask<AuthenticateResponse>(
        AuthenticateRequest.token(token(userId)),
        AuthenticateResponse,
      )
      const lobby = await client.ask<JoinLobbyResponse>(
        JoinLobbyRequest.of(),
        JoinLobbyResponse,
      )
      const list = await client.next<GameListEvent>(GameListEvent)
      const created = await client.ask<CreateGameResponse>(
        CreateGameRequest.master(`room-of-${userId}`),
        CreateGameResponse,
      )
      games.report(`room-of-${userId}`, { newUsers: [userId] })

      const joined = await client.ask<JoinGameResponse>(
        JoinGameRequest.master(`room-of-${userId}`, JoinMode.REJOIN_ONLY),
        JoinGameResponse,
      )
      const peer =
        client.channel === null ? null : PhotonPeer.of(client.channel)
      await client.quit()

      return [
        [login.returnCode, login.grant?.userId, lobby.returnCode],
        list.games.size,
        [created.returnCode, created.address],
        [joined.returnCode, joined.address],
        peer?.secure,
      ]
    }

    /**
     * What a client over TLS is told
     * @param userId who logged in
     * @param listed games in the lobby on arrival
     */
    const told = (userId: string, listed: number): unknown[] => [
      [ErrorCode.OK, userId, ErrorCode.OK],
      listed,
      [ErrorCode.OK, 'wss://games.example:19091'],
      [ErrorCode.OK, 'wss://games.example:19091'],
      true,
    ]

    expect<unknown[]>([
      await visit(Subprotocol.GP_BINARY_V18, 'binary'),
      await visit(Subprotocol.JSON, 'json'),
    ]).toEqual([told('binary', 0), told('json', 1)])
  })

  test('matches the properties of JSON clients and binary clients', async (): Promise<void> => {
    const { games, port, web } = await stage()
    const binary = await enter(port, 'binary')
    const json = await Lobbyist.browse(web, ServerRole.MASTER, {
      /**
       * What the frames carry
       */
      protocol: Subprotocol.JSON,
    })
    await json.ask<AuthenticateResponse>(
      AuthenticateRequest.token(token('json')),
      AuthenticateResponse,
    )

    /**
     * Room options the way the JavaScript SDK sends them
     * @param maxPlayers most players allowed
     */
    const options = (maxPlayers: number): RoomOptions =>
      RoomOptions.of(
        PhotonHashtable.of().set(
          PhotonValue.string(String(GameProperty.MAX_PLAYERS)),
          PhotonValue.int(maxPlayers),
        ),
      )

    const crowded = await json.ask<CreateGameResponse>(
      CreateGameRequest.of(
        'web',
        null,
        ['a', 'b'],
        null,
        null,
        false,
        options(1),
      ),
      CreateGameResponse,
    )
    const created = await json.ask<CreateGameResponse>(
      CreateGameRequest.of('web', null, null, null, null, false, options(4)),
      CreateGameResponse,
    )
    await binary.ask<CreateGameResponse>(
      CreateGameRequest.master('native'),
      CreateGameResponse,
    )
    games.report('web', { maxPlayers: 4 }, { map: PhotonValue.string('dust') })
    games.report('native', { maxPlayers: 6 }, { level: PhotonValue.int(3) })

    const fromJson = await json.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        PhotonHashtable.of()
          .set(
            PhotonValue.string(String(GameProperty.MAX_PLAYERS)),
            PhotonValue.int(6),
          )
          .set(PhotonValue.string('level'), PhotonValue.int(3)),
      ),
      JoinRandomGameResponse,
    )
    const fromBinary = await binary.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        PhotonHashtable.of()
          .set(PhotonValue.byte(GameProperty.MAX_PLAYERS), PhotonValue.byte(4))
          .set(PhotonValue.string('map'), PhotonValue.string('dust')),
      ),
      JoinRandomGameResponse,
    )
    const untyped = await json.ask<JoinRandomGameResponse>(
      JoinRandomGameRequest.of(
        PhotonHashtable.of().set(
          PhotonValue.string(String(GameProperty.MAX_PLAYERS)),
          PhotonValue.string('six'),
        ),
      ),
      JoinRandomGameResponse,
    )

    expect<unknown[]>([
      outcome(crowded),
      [created.returnCode, created.address],
      [fromJson.returnCode, fromJson.roomName],
      [fromBinary.returnCode, fromBinary.roomName],
      outcome(untyped),
    ]).toEqual([
      [
        ErrorCode.OPERATION_INVALID,
        'Reserved slots count is bigger then max player value',
      ],
      [ErrorCode.OK, 'ws://127.0.0.1:9091'],
      [ErrorCode.OK, 'native'],
      [ErrorCode.OK, 'web'],
      [
        ErrorCode.OPERATION_INVALID,
        'Invalid type for property MaxPlayers. Expected type System.Byte but is System.String',
      ],
    ])

    await Promise.all([binary.quit(), json.quit()])
  })

  test('logs clients in by the token of an authenticate once', async (): Promise<void> => {
    const names = await desk()
    const { port, udp, web } = await stage()

    /**
     * Authenticates once on the Name Server for a transport
     * @param transport one of the connection protocols
     * @param mode one of the encryption modes
     * @param userId who to log in as
     */
    const once = async (
      transport: number,
      mode: number,
      userId: string,
    ): Promise<AuthenticateOnceResponse> => {
      const client = await Lobbyist.connect(names.port, ServerRole.NAME)
      await client.encrypt()

      const granted = await client.ask<AuthenticateOnceResponse>(
        AuthenticateOnceRequest.of(
          transport,
          mode,
          Credentials.of('app', '1.0', 'eu', userId),
        ),
        AuthenticateOnceResponse,
        true,
      )
      await client.quit()

      return granted
    }

    /**
     * Reads the Master's answer to the init and joins the lobby
     * @param client a client whose init carried a token
     * @param encrypted whether the operation goes out encrypted
     */
    const arrive = async (
      client: Lobbyist,
      encrypted: boolean,
    ): Promise<unknown[]> => {
      const welcome = await client.next<AuthenticateOnceResponse>(
        AuthenticateOnceResponse,
      )
      const lobby = await client.ask<JoinLobbyResponse>(
        JoinLobbyRequest.of(),
        JoinLobbyResponse,
        encrypted,
      )
      const channel = client.channel
      const peer = channel === null ? null : PhotonPeer.of(channel)
      const sealed = channel === null ? null : EnetPeer.of(channel)?.encrypted
      await client.quit()

      return [
        welcome.returnCode,
        welcome.grant?.token !== null,
        lobby.returnCode,
        peer?.confidential,
        sealed ?? null,
      ]
    }

    const overTcp = await once(
      ConnectionProtocol.TCP,
      EncryptionMode.PAYLOAD,
      'tcp',
    )
    const overUdp = await once(
      ConnectionProtocol.UDP,
      EncryptionMode.DATAGRAM,
      'udp',
    )
    const overWeb = await once(
      ConnectionProtocol.WEB_SOCKET,
      EncryptionMode.PAYLOAD,
      'web',
    )

    const arrivals = [
      await arrive(
        await Lobbyist.connect(
          port,
          ServerRole.MASTER,
          {
            /**
             * Logs the client in
             */
            token: overTcp.grant?.token ?? null,
          },
          overTcp.grant?.encryptionData ?? null,
        ),
        true,
      ),
      await arrive(
        await Lobbyist.beam(
          udp,
          ServerRole.MASTER,
          {
            /**
             * Logs the client in
             */
            token: overUdp.grant?.token ?? null,
          },
          overUdp.grant?.encryptionData ?? null,
        ),
        false,
      ),
      await arrive(
        await Lobbyist.browse(
          web,
          ServerRole.MASTER,
          {
            /**
             * Logs the client in
             */
            token: overWeb.grant?.token ?? null,
          },
          false,
          overWeb.grant?.encryptionData ?? null,
        ),
        true,
      ),
    ]

    const forged = await Lobbyist.connect(port, ServerRole.MASTER, {
      /**
       * Logs the client in
       */
      token: PhotonValue.string('not a token'),
    })
    const refused = await forged.next<AuthenticateOnceResponse>(
      AuthenticateOnceResponse,
    )
    await forged.gone

    expect<unknown[]>([
      [overTcp.returnCode, overUdp.returnCode, overWeb.returnCode],
      arrivals,
      refused.returnCode,
    ]).toEqual([
      [ErrorCode.OK, ErrorCode.OK, ErrorCode.OK],
      [
        [ErrorCode.OK, true, ErrorCode.OK, true, null],
        [ErrorCode.OK, true, ErrorCode.OK, true, true],
        [ErrorCode.OK, true, ErrorCode.OK, true, null],
      ],
      ErrorCode.INVALID_AUTHENTICATION,
    ])
  })

  test('sends every client of a redirecting node to the master node', async (): Promise<void> => {
    const { port, udp, web } = await stage({
      /**
       * Makes the Master a redirecting node
       */
      redirect: {
        /**
         * Address of the master node
         */
        publicIpAddress: '10.1.1.1',
        /**
         * Port TCP clients are sent to
         */
        tcp: 4530,
        /**
         * Port UDP clients are sent to
         */
        udp: 5055,
        /**
         * Port WebSocket clients are sent to
         */
        webSocket: 9090,
      },
    })

    /**
     * Sends a login and a create and hangs up
     * @param client a connected client
     */
    const knock = async (client: Lobbyist): Promise<unknown[]> => {
      const tap = new Tap()
      client.channel?.pipeline.addBefore<Tap>('codec', 'tap', tap)

      const login = await client.ask<AuthenticateResponse>(
        AuthenticateRequest.token(token('anyone')),
        AuthenticateResponse,
      )
      const created = await client.ask<CreateGameResponse>(
        CreateGameRequest.master('den'),
        CreateGameResponse,
      )
      await client.quit()

      return [outcome(login), outcome(created), tap.targets]
    }

    /**
     * What a client hears on a redirecting node
     * @param address where it's sent
     */
    const redirected = (address: string): unknown[] => [
      [ErrorCode.REDIRECT_REPEAT, 'redirect'],
      [ErrorCode.REDIRECT_REPEAT, 'redirect'],
      [
        [address, 0],
        [address, 0],
      ],
    ]

    expect<unknown[]>([
      await knock(await Lobbyist.connect(port, ServerRole.MASTER)),
      await knock(await Lobbyist.beam(udp, ServerRole.MASTER)),
      await knock(await Lobbyist.browse(web, ServerRole.MASTER)),
    ]).toEqual([
      redirected('10.1.1.1:4530'),
      redirected('10.1.1.1:5055'),
      redirected('10.1.1.1:9090'),
    ])
  })

  test('hangs up on clients that stay silent', async (): Promise<void> => {
    const { port, web } = await stage({
      /**
       * Gives silent clients a few ms
       */
      inactivityTimeout: 30,
    })
    const tcp = await Lobbyist.connect(port, ServerRole.MASTER)
    const socket = await Lobbyist.browse(web, ServerRole.MASTER)

    await Promise.all([tcp.gone, socket.gone])

    expect<boolean[]>([
      tcp.channel?.isActive ?? false,
      socket.channel?.isActive ?? false,
    ]).toEqual([false, false])
  })
})
