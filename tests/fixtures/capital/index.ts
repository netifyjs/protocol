import { ByteBuf, ServerBootstrap, type ServerChannel } from '@netifyjs/netify'

import {
  TokenKeys,
  type TokenSettings,
} from '../../../src/photon/authentication/index.ts'
import {
  AuthenticateRequest,
  AuthenticateResponse,
  type CreateGameResponse,
  type GameListEvent,
  type GameListUpdateEvent,
  type GetGameListResponse,
  type JoinGameResponse,
  type JoinRandomGameResponse,
  LobbyType,
  ServerRole,
} from '../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
  Protocol18,
} from '../../../src/photon/binary/index.ts'
import { ConnectionProtocol } from '../../../src/photon/crypto/protocol/index.ts'
import { EnetServer } from '../../../src/photon/enet/index.ts'
import {
  MasterServer,
  type MasterServerConfig,
} from '../../../src/photon/master/index.ts'
import {
  NameServer,
  type NameServerConfig,
} from '../../../src/photon/name/index.ts'
import type {
  GameServerInfo,
  GameUpdate,
  MasterFeed,
} from '../../../src/photon/registry/index.ts'
import { Certificates } from '../certificate/index.ts'
import { Lobbyist } from '../lobbyist/index.ts'

/**
 * Keys the Name Server and the Master share
 */
export const keys: TokenSettings = {
  tokenKey: 'master-test-token-key',
  hmacKey: 'master-test-hmac-key',
}

/**
 * The address the fake Game Server gives TCP clients
 */
export const ADDRESS = '127.0.0.1:4531'

/**
 * Writes property tables the way a Game Server reports them
 */
const protocol = new Protocol18()

/**
 * A value as GpBinary 1.8 bytes
 * @param value what to write
 */
export const encoded = (value: PhotonValue): Uint8Array => {
  const buffer = ByteBuf.allocate(256)
  protocol.writeValue(value, buffer)

  return buffer.readBytes(buffer.readableBytes)
}

/**
 * A property table from names and values
 * @param entries each property name with its value
 */
export const table = (
  entries: Readonly<Record<string, PhotonValue>>,
): PhotonHashtable => {
  const properties = PhotonHashtable.of()
  for (const [name, value] of Object.entries<PhotonValue>(entries)) {
    properties.set(PhotonValue.string(name), value)
  }

  return properties
}

/**
 * A Game Server that reports whatever a test tells it to
 * @class
 */
export class FakeGameServer {
  /**
   * What it tells the Master about itself
   */
  public readonly info: GameServerInfo

  /**
   * The Master it reports to
   */
  private readonly feed: MasterFeed

  /**
   * @param feed the Master it reports to
   * @param id stays the same across reconnects
   * @param overrides what differs from an idle server on every transport
   */
  public constructor(
    feed: MasterFeed,
    id = 'gs-1',
    overrides: Partial<GameServerInfo> = {},
  ) {
    this.feed = feed
    this.info = {
      id,
      addresses: {
        [ConnectionProtocol.UDP]: {
          ipv4: '127.0.0.1:5056',
          ipv6: null,
          hostname: null,
        },
        [ConnectionProtocol.TCP]: { ipv4: ADDRESS, ipv6: null, hostname: null },
        [ConnectionProtocol.WEB_SOCKET]: {
          ipv4: 'ws://127.0.0.1:9091',
          ipv6: null,
          hostname: null,
        },
        [ConnectionProtocol.WEB_SOCKET_SECURE]: {
          ipv4: null,
          ipv6: null,
          hostname: 'wss://games.example:19091',
        },
      },
      protocols: null,
      priority: 0,
      loadLevel: 0,
      loadLevels: 5,
      state: 0,
      ...overrides,
    }
  }

  /**
   * Announces itself
   */
  public register(): this {
    this.feed.register(this.info)

    return this
  }

  /**
   * Reports a game
   * @param game name of the game
   * @param changes what differs from an empty report
   * @param properties changed properties, or null
   */
  public report(
    game: string,
    changes: Partial<GameUpdate> = {},
    properties: Readonly<Record<string, PhotonValue>> | null = null,
  ): void {
    this.feed.update(this.info.id, {
      application: 'app',
      version: '1.0',
      game,
      lobby: null,
      lobbyType: LobbyType.DEFAULT,
      reinitialize: false,
      actorCount: 1,
      inactiveCount: 0,
      newUsers: [],
      removedUsers: [],
      inactiveUsers: [],
      failedToAdd: [],
      excludedUsers: [],
      expectedUsers: null,
      maxPlayers: null,
      isOpen: null,
      isVisible: null,
      isPersistent: null,
      checkUserIdOnJoin: null,
      propertyFilter: null,
      properties:
        properties === null
          ? null
          : encoded(PhotonValue.hashtable(table(properties))),
      ...changes,
    })
  }

  /**
   * Reports a game that's gone
   * @param game name of the game
   */
  public close(game: string): void {
    this.feed.remove(this.info.id, 'app', '1.0', game)
  }
}

/**
 * A Master with its listener and its fake Game Server
 */
export type Stage = {
  /**
   * The Master
   */
  readonly master: MasterServer

  /**
   * The Game Server registered with it
   */
  readonly games: FakeGameServer

  /**
   * Where TCP clients connect
   */
  readonly port: number

  /**
   * Where UDP clients connect
   */
  readonly udp: number

  /**
   * Where WebSocket clients connect
   */
  readonly web: number

  /**
   * Where clients that count as secure WebSockets connect
   */
  readonly secure: number

  /**
   * Where WebSocket clients connect over TLS
   */
  readonly sealed: number
}

const masters: (MasterServer | NameServer)[] = []
const listeners: ServerChannel[] = []
const sockets: EnetServer[] = []

/**
 * Loopback, any free port
 */
const local = { hostname: '127.0.0.1', port: 0 }

/**
 * Starts a Master on a free loopback port
 * @param overrides settings that differ from the shared ones
 */
export const stage = async (
  overrides: MasterServerConfig = {},
): Promise<Stage> => {
  const master = MasterServer.of({
    /**
     * Keys every server shares
     */
    token: keys,
    /**
     * No application statistics
     */
    appStatsPublishInterval: 0,
    /**
     * Publishes list changes every few ms
     */
    gameChangesPublishInterval: 5,
    ...overrides,
  })
  const listener = await new ServerBootstrap()
    .childHandler(master.tcp())
    .bind(local)
  const web = await new ServerBootstrap()
    .childHandler(master.webSocket())
    .bind(local)
  const secure = await new ServerBootstrap()
    .childHandler(master.webSocket(true))
    .bind(local)
  const sealed = await new ServerBootstrap()
    .options({
      /**
       * A certificate no authority signed
       */
      tls: await Certificates.selfSigned(),
    })
    .childHandler(master.webSocket(true))
    .bind(local)
  const udp = await EnetServer.bind({
    ...local,
    /**
     * Acks leave on the next turn
     */
    ackDelay: 0,
    /**
     * Messages leave on the next turn
     */
    sendDelay: 0,
    /**
     * Resends come early
     */
    resendTimeout: 20,
    /**
     * The Master over reliable UDP
     */
    setup: master.udp(),
  })

  masters.push(master)
  listeners.push(listener, web, secure, sealed)
  sockets.push(udp)
  return {
    master,
    games: new FakeGameServer(master.feed).register(),
    port: listener.port,
    udp: udp.port,
    web: web.port,
    secure: secure.port,
    sealed: sealed.port,
  }
}

/**
 * Where the listeners of one server ended up
 */
export type Ports = {
  /**
   * Where TCP clients connect
   */
  readonly port: number

  /**
   * Where UDP clients connect
   */
  readonly udp: number

  /**
   * Where WebSocket clients connect
   */
  readonly web: number

  /**
   * Where clients that count as secure WebSockets connect
   */
  readonly secure: number

  /**
   * Where WebSocket clients connect over TLS
   */
  readonly sealed: number
}

/**
 * Starts a Name Server on free loopback ports
 * @param overrides settings that differ from one region with the shared keys
 */
export const desk = async (
  overrides: Partial<NameServerConfig> = {},
): Promise<Ports> => {
  const server = NameServer.of({
    /**
     * One region on loopback
     */
    nodes: [{ region: 'eu', address: '127.0.0.1', hostname: 'eu.master.test' }],
    /**
     * Keys every server shares
     */
    token: keys,
    ...overrides,
  })
  const listener = await new ServerBootstrap()
    .childHandler(server.tcp())
    .bind(local)
  const web = await new ServerBootstrap()
    .childHandler(server.webSocket())
    .bind(local)
  const secure = await new ServerBootstrap()
    .childHandler(server.webSocket(true))
    .bind(local)
  const sealed = await new ServerBootstrap()
    .options({
      /**
       * A certificate no authority signed
       */
      tls: await Certificates.selfSigned(),
    })
    .childHandler(server.webSocket(true))
    .bind(local)
  const udp = await EnetServer.bind({
    ...local,
    /**
     * Acks leave on the next turn
     */
    ackDelay: 0,
    /**
     * Messages leave on the next turn
     */
    sendDelay: 0,
    /**
     * Resends come early
     */
    resendTimeout: 20,
    /**
     * The Name Server over reliable UDP
     */
    setup: server.udp(),
  })

  masters.push(server)
  listeners.push(listener, web, secure, sealed)
  sockets.push(udp)
  return {
    port: listener.port,
    udp: udp.port,
    web: web.port,
    secure: secure.port,
    sealed: sealed.port,
  }
}

/**
 * Stops every server a test file started
 */
export const strike = async (): Promise<void> => {
  for (const master of masters.splice(0)) {
    master.shutdown()
  }

  await Promise.all([
    ...listeners
      .splice(0)
      .map<Promise<void>>((listener: ServerChannel): Promise<void> =>
        listener.close(),
      ),
    ...sockets
      .splice(0)
      .map<Promise<void>>((socket: EnetServer): Promise<void> =>
        socket.shutdown(),
      ),
  ])
}

/**
 * A token the way a Name Server hands it out
 * @param userId who it's for
 * @param authCookie what custom authentication left behind
 */
export const token = (
  userId: string,
  authCookie: Readonly<Record<string, unknown>> | null = null,
): PhotonValue => {
  const authority = TokenKeys.authority(keys, TokenKeys.NAME)
  if (authority === null) throw new Error('Token keys are missing')

  return PhotonValue.string(
    authority.seal(
      authority.issue(
        authCookie === null ? { userId } : { userId, authCookie },
      ),
      false,
    ),
  )
}

/**
 * Connects a client and logs it in by token
 * @param port where the Master listens
 * @param userId who to log in as
 * @param authCookie what custom authentication left behind
 */
export const enter = async (
  port: number,
  userId: string,
  authCookie: Readonly<Record<string, unknown>> | null = null,
): Promise<Lobbyist> => {
  const client = await Lobbyist.connect(port, ServerRole.MASTER)
  await client.ask<AuthenticateResponse>(
    AuthenticateRequest.token(token(userId, authCookie)),
    AuthenticateResponse,
  )

  return client
}

/**
 * Return code and message of an answer
 * @param reply what the Master answered
 */
export const outcome = (
  reply:
    | AuthenticateResponse
    | CreateGameResponse
    | GetGameListResponse
    | JoinGameResponse
    | JoinRandomGameResponse,
): readonly [number, string | null] => [reply.returnCode, reply.debugMessage]

/**
 * One list entry as plain values, by well-known key or property name
 * @param event the list a client got
 * @param game name of the game
 */
export const listed = (
  event: GameListEvent | GameListUpdateEvent | GetGameListResponse,
  game: string,
): Record<string, unknown> | null => {
  const entry = event.games?.get(PhotonValue.string(game))?.table() ?? null
  if (entry === null) return null

  return Object.fromEntries<unknown>(
    [...entry.entries()].map<[string, unknown]>(
      ([key, value]: readonly [PhotonValue, PhotonValue]): [
        string,
        unknown,
      ] => [
        typeof key.data === 'number' ? String(key.data) : (key.text() ?? ''),
        value.data,
      ],
    ),
  )
}
