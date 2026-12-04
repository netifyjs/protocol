import type { Channel, ChannelSetup } from '@netifyjs/netify'

import { Layout } from '../../../scale/layout/index.ts'
import { TokenGate } from '../../authentication/gate/index.ts'
import { TokenKeys } from '../../authentication/keys/index.ts'
import { Grid } from '../../cluster/grid/index.ts'
import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import type { Authenticator } from '../../game/authenticator/index.ts'
import { type Clock, WallClock } from '../../game/clock/index.ts'
import { GameServer } from '../../game/server/index.ts'
import { MasterServer } from '../../master/server/index.ts'
import type { MasterServerConfig } from '../../master/settings/index.ts'
import type { NodeConfig } from '../../name/config/index.ts'
import { MasterNode } from '../../name/node/index.ts'
import { NameServer } from '../../name/server/index.ts'
import type {
  GameServerInfo,
  MasterFeed,
  ServerAddress,
} from '../../registry/index.ts'
import type {
  GameRoleConfig,
  MasterRoleConfig,
  NameRoleConfig,
  PhotonConfig,
  RoleName,
} from '../config/index.ts'
import { GateAuthenticator } from '../gatekeeper/index.ts'
import { Listeners, type Mountable } from '../listeners/index.ts'
import { PortTable, type RolePorts } from '../ports/index.ts'

/**
 * Ports every server of a process ended up on
 */
export type BoundPorts = {
  /**
   * The Name Server's, or null
   */
  readonly name: RolePorts | null

  /**
   * The Master Server's, or null
   */
  readonly master: RolePorts | null

  /**
   * One entry per Game Server
   */
  readonly games: readonly RolePorts[]
}

/**
 * A Name Server, a Master and Game Servers wired together in one process
 * @class
 */
export class PhotonServer {
  /**
   * Region code of a deployment that names none
   */
  public static readonly REGION: string = 'eu'

  /**
   * Address clients are sent to unless told otherwise
   */
  public static readonly ADDRESS: string = '127.0.0.1'

  /**
   * What the deployment is set up with
   */
  private readonly config: PhotonConfig

  /**
   * Servers this process runs
   */
  private readonly roles: readonly RoleName[]

  /**
   * Runs the waits of the Game Servers
   */
  private readonly clock: Clock

  /**
   * Shares the deployment with other workers, or null
   */
  public readonly grid: Grid | null

  /**
   * Every bound listener
   */
  private readonly listeners: Listeners[]

  /**
   * Game Servers that started
   */
  private readonly games: GameServer[]

  /**
   * The Name Server once bound, or null
   */
  private naming: NameServer | null

  /**
   * The Master once bound, or null
   */
  private mastering: MasterServer | null

  /**
   * Ports the listeners ended up on, or null
   */
  private bound: BoundPorts | null

  /**
   * @param config what the deployment is set up with
   */
  private constructor(config: PhotonConfig) {
    const scaling = config.scaling ?? null
    Layout.check(scaling?.link)

    this.config = config
    this.roles = config.roles ?? ['name', 'master', 'game']
    this.clock = config.clock ?? new WallClock()
    this.listeners = []
    this.games = []
    this.naming = null
    this.mastering = null
    this.bound = null
    this.grid =
      scaling === null
        ? null
        : Grid.of({
            /**
             * Link, layout and placement
             */
            scaling,
            /**
             * Keys every shard shares
             */
            token: config.token,
            /**
             * Limits of the Master role
             */
            master: PhotonServer.mastered(config),
            /**
             * Runs the waits of moved sessions
             */
            clock: this.clock,
            ...(config.logger === undefined ? {} : { logger: config.logger }),
          })
  }

  /**
   * A deployment that listens once bound
   * @param config what the deployment is set up with
   */
  public static of(config: PhotonConfig): PhotonServer {
    const reason = PhotonServer.refusal(config)
    if (reason !== null) throw new Error(reason)

    return new PhotonServer(config)
  }

  /**
   * One server of a deployment on its own
   * @param config what the deployment is set up with
   * @param role which server to run
   */
  public static role(config: PhotonConfig, role: RoleName): PhotonServer {
    return PhotonServer.of({
      ...config,
      /**
       * Nothing else runs here
       */
      roles: [role],
    })
  }

  /**
   * What's wrong with a configuration, or null
   * @param config what the caller passed in
   */
  private static refusal(config: PhotonConfig): string | null {
    const roles = config.roles ?? ['name', 'master', 'game']
    const scaled = (config.scaling ?? null) !== null
    if (roles.length === 0) return 'Roles are missing'
    if (config.token.tokenKey === '') return 'Token key is missing'
    if (roles.includes('game') && !roles.includes('master') && !scaled) {
      return 'Master is missing'
    }

    if (scaled && (config.games?.length ?? 1) > 1) {
      return 'Shard runs one Game Server'
    }

    return null
  }

  /**
   * The Master's settings as its server takes them
   * @param config what the deployment is set up with
   */
  private static mastered(config: PhotonConfig): MasterServerConfig {
    const settings: MasterRoleConfig = config.master ?? {}

    return {
      ...settings,
      /**
       * Shared by every server
       */
      token: config.token,
      ...(config.applications === undefined
        ? {}
        : { applications: config.applications }),
      ...(config.authentication === undefined
        ? {}
        : { authentication: config.authentication }),
    }
  }

  /**
   * Ports the listeners ended up on
   */
  public get ports(): BoundPorts {
    if (this.bound === null) throw new Error('Server is not bound')

    return this.bound
  }

  /**
   * The Name Server, or null
   */
  public get name(): NameServer | null {
    return this.naming
  }

  /**
   * The Master Server, or null
   */
  public get master(): MasterServer | null {
    return this.mastering
  }

  /**
   * Every Game Server of this process
   */
  public get gameServers(): readonly GameServer[] {
    return this.games
  }

  /**
   * Binds every listener of every role
   */
  public async bind(): Promise<this> {
    if (this.bound !== null) throw new Error('Server is already bound')

    try {
      this.bound = await this.open()
    } catch (cause) {
      await this.shutdown()
      throw new Error('Server failed to start', { cause })
    }

    return this
  }

  /**
   * Stops every server and closes every listener
   * @param timeout time open connections get to end in ms
   */
  public async shutdown(timeout = 0): Promise<void> {
    const listeners = this.listeners.splice(0)
    const closing = Promise.all(
      listeners.map((listener: Listeners): Promise<void> =>
        timeout > 0 ? listener.shutdown(timeout) : listener.close(),
      ),
    )

    for (const game of this.games.splice(0)) {
      game.shutdown()
    }

    await this.grid?.shutdown()
    await closing

    this.mastering?.shutdown()
    this.naming?.shutdown()
    this.mastering = null
    this.naming = null
    this.bound = null
  }

  /**
   * Builds and binds the servers in the order they need each other
   */
  private async open(): Promise<BoundPorts> {
    const master = this.roles.includes('master')
      ? MasterServer.of(PhotonServer.mastered(this.config))
      : null
    this.mastering = master

    const mastered =
      master === null
        ? null
        : await this.listen(
            'master',
            this.grid?.master(master) ?? master,
            this.config.master?.ports,
          )
    const feed = this.grid?.feed(master?.feed ?? null) ?? master?.feed ?? null
    const games = this.roles.includes('game') ? await this.play(feed) : []
    const named = this.roles.includes('name')
      ? await this.direct(mastered)
      : null

    this.grid?.start(
      mastered === null ? null : this.masters(mastered),
      this.games[0]?.info.addresses ?? null,
    )

    return { name: named, master: mastered, games }
  }

  /**
   * Starts every Game Server on its own listeners
   * @param feed the Master, or null
   */
  private async play(feed: MasterFeed | null): Promise<RolePorts[]> {
    if (feed === null) throw new Error('Master is missing')

    const authority = TokenKeys.authority(
      this.config.token,
      TokenKeys.GAME,
      (): number => this.clock.now(),
    )
    if (authority === null) throw new Error('Token key is missing')

    const credentials = this.config.authentication?.enabled ?? false
    const authenticator = new GateAuthenticator(
      new TokenGate(authority, credentials),
      authority,
      credentials,
    )
    const ports: RolePorts[] = []
    for (const [index, settings] of (this.config.games ?? [{}]).entries()) {
      ports.push(await this.seat(settings, index, feed, authenticator))
    }

    return ports
  }

  /**
   * Binds one Game Server and announces it to the Master
   * @param settings how the server is set up
   * @param index place among the Game Servers
   * @param feed the Master
   * @param authenticator decides who gets in
   */
  private async seat(
    settings: GameRoleConfig,
    index: number,
    feed: MasterFeed,
    authenticator: Authenticator,
  ): Promise<RolePorts> {
    const ready = Promise.withResolvers<Mountable>()
    const late: Mountable = {
      tcp: (): ChannelSetup => PhotonServer.deferred(ready.promise, 'tcp'),
      udp: (): ChannelSetup => PhotonServer.deferred(ready.promise, 'udp'),
      webSocket: (secure = false): ChannelSetup =>
        PhotonServer.deferred(ready.promise, secure ? 'secure' : 'webSocket'),
    }
    const bound = await this.listen('game', late, settings.ports, index)
    const address = this.config.address ?? PhotonServer.ADDRESS
    const game = GameServer.of(
      {
        ...settings,
        ...(this.grid === null
          ? {}
          : { id: this.grid.gameId(settings.id), sharedFrames: false }),
        /**
         * Where clients are sent
         */
        address,
        /**
         * Where IPv6 clients are sent, or null
         */
        addressV6: this.config.addressV6 ?? null,
        /**
         * Name clients resolve
         */
        hostname: this.config.hostname ?? address,
        /**
         * Port the UDP listener got, or null
         */
        udpPort: bound.udp,
        /**
         * Port the TCP listener got, or null
         */
        tcpPort: bound.tcp,
        /**
         * Port the WebSocket listener got, or null
         */
        webSocketPort: bound.webSocket,
        /**
         * Port the secure WebSocket listener got, or null
         */
        secureWebSocketPort: bound.secureWebSocket,
      },
      feed,
      authenticator,
      this.clock,
    )

    this.games.push(game)
    ready.resolve(this.grid?.game(game) ?? game)
    game.start()
    if (this.grid !== null) feed.replicated(game.info.id)

    return bound
  }

  /**
   * Binds the Name Server and points it at the Master
   * @param master ports the Master got, or null
   */
  private async direct(master: RolePorts | null): Promise<RolePorts> {
    const { ports, region, cluster, nodes, ...settings }: NameRoleConfig =
      this.config.name ?? {}
    const local = this.node(master, region, cluster)
    const name = NameServer.of({
      ...settings,
      /**
       * This deployment's Master first, then the others
       */
      nodes: [local, ...(nodes ?? [])],
      /**
       * Shared by every server
       */
      token: this.config.token,
      ...(this.config.applications === undefined
        ? {}
        : { applications: this.config.applications }),
      ...(this.config.authentication === undefined
        ? {}
        : { authentication: this.config.authentication }),
    })
    this.naming = name

    return this.listen('name', this.grid?.name(name) ?? name, ports)
  }

  /**
   * This deployment's Master as a Name Server lists it
   * @param master ports the Master got, or null
   * @param region region code, or nothing
   * @param cluster cluster name, or nothing
   */
  private node(
    master: RolePorts | null,
    region: string | undefined,
    cluster: string | undefined,
  ): NodeConfig {
    const ports =
      master ??
      PortTable.plan(
        'master',
        this.config.master?.ports,
        (this.config.tls ?? null) !== null,
        this.grid?.shift,
      )
    const address = this.config.address ?? PhotonServer.ADDRESS

    return {
      region: region ?? PhotonServer.REGION,
      ...(cluster === undefined ? {} : { cluster }),
      address,
      ...(this.config.addressV6 === undefined
        ? {}
        : { addressIpv6: this.config.addressV6 }),
      hostname: this.config.hostname ?? address,
      /**
       * Ports the Master listens on
       */
      ports: {
        udp: ports.udp ?? 0,
        tcp: ports.tcp ?? 0,
        webSocket: ports.webSocket ?? 0,
        secureWebSocket: ports.secureWebSocket ?? 0,
      },
    }
  }

  /**
   * The Master's addresses on every transport and in every form
   * @param ports ports the Master got
   */
  private masters(ports: RolePorts): GameServerInfo['addresses'] {
    const node = new MasterNode(this.node(ports, undefined, undefined))
    const addresses: Record<number, ServerAddress> = {}
    const listening: readonly [number, number | null][] = [
      [ConnectionProtocol.UDP, ports.udp],
      [ConnectionProtocol.TCP, ports.tcp],
      [ConnectionProtocol.WEB_SOCKET, ports.webSocket],
      [ConnectionProtocol.WEB_SOCKET_SECURE, ports.secureWebSocket],
    ]

    for (const [transport, port] of listening) {
      if (port === null) continue

      addresses[transport] = {
        ipv4: node.endpoint(transport, false, false),
        ipv6: node.endpoint(transport, true, false),
        hostname: node.endpoint(transport, false, true),
      }
    }

    return addresses
  }

  /**
   * Binds the listeners of one server
   * @param role which server
   * @param server what the connections get
   * @param chosen ports the configuration names
   * @param index place among servers of the same role
   */
  private async listen(
    role: RoleName,
    server: Mountable,
    chosen: GameRoleConfig['ports'],
    index = 0,
  ): Promise<RolePorts> {
    const tls = this.config.tls ?? null
    const listeners = await Listeners.bind(server, {
      hostname: this.config.bind,
      /**
       * Stock ports unless told otherwise
       */
      ports: PortTable.plan(
        role,
        chosen,
        tls !== null,
        this.grid?.shift,
        index,
      ),
      tls,
      /**
       * Workers behind shared ports all take connections
       */
      reusePort: this.grid?.reusePort ?? false,
      /**
       * Timing and limits of reliable UDP
       */
      udp: this.config.udp ?? {},
      logger: this.config.logger,
    })

    this.listeners.push(listeners)
    return listeners.ports
  }

  /**
   * What a connection gets from a server that isn't built yet
   * @param ready resolves with the server
   * @param transport which listener the connection came in on
   */
  private static deferred(
    ready: Promise<Mountable>,
    transport: 'tcp' | 'udp' | 'webSocket' | 'secure',
  ): ChannelSetup {
    return async (channel: Channel): Promise<void> => {
      const server = await ready
      const setup =
        transport === 'tcp'
          ? server.tcp()
          : transport === 'udp'
            ? server.udp()
            : server.webSocket(transport === 'secure')

      await setup(channel)
    }
  }
}
