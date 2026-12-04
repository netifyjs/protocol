import { type Channel, type ChannelSetup } from '@netifyjs/netify'
import { QuietWatch } from '../../message/watch/index.ts'
import { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import { BalancingCodec } from '../../balancing/codec/index.ts'
import { ServerRole } from '../../balancing/role/index.ts'
import { ConnectionEncryption } from '../../crypto/connection/index.ts'
import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import { Refusal } from '../../crypto/refusal/index.ts'
import { HookSender } from '../../hooks/sender/index.ts'
import type { InitRequest } from '../../message/init/request/index.ts'
import type { PhotonPeer } from '../../message/peer/index.ts'
import {
  type MessageServerOptions,
  MessagePipeline,
} from '../../message/pipeline/index.ts'
import type {
  GameServerInfo,
  MasterFeed,
  ServerAddress,
} from '../../registry/index.ts'
import type { Authenticator } from '../authenticator/index.ts'
import {
  type Alarm,
  type Clock,
  StampClock,
  WallClock,
} from '../clock/index.ts'
import { GameGate } from '../gate/index.ts'
import { CallGuard } from '../guard/index.ts'
import { GameHandler } from '../handler/index.ts'
import { GamePeer } from '../peer/index.ts'
import { Herald } from '../report/index.ts'
import { Rooms } from '../rooms/index.ts'
import { SharedFrames } from '../shared/index.ts'
import { GameConfiguration, type GameSettings } from '../settings/index.ts'
import { TouchHandler } from '../touch/index.ts'

/**
 * A Photon Game Server, ready to mount on any transport
 * @class
 */
export class GameServer {
  /**
   * Pipeline name of the idle watch
   */
  public static readonly idle: string = 'photon:idle'

  /**
   * Pipeline name of the touch stamp
   */
  public static readonly touch: string = 'photon:game:touch'

  /**
   * Pipeline name of the operation gate
   */
  public static readonly gate: string = 'photon:game:gate'

  /**
   * Pipeline name of the packet codec
   */
  public static readonly codec: string = 'photon:balancing'

  /**
   * Pipeline name of the dispatcher
   */
  public static readonly dispatcher: string = 'photon:dispatcher'

  /**
   * Every room of the server
   */
  public readonly rooms: Rooms

  /**
   * Limits, waits and addresses
   */
  private readonly configuration: GameConfiguration

  /**
   * The Master
   */
  private readonly feed: MasterFeed

  /**
   * Decides who gets in
   */
  private readonly authenticator: Authenticator

  /**
   * Tells the time and runs the waits
   */
  private readonly clock: Clock

  /**
   * Decides which WebRPC calls go out
   */
  private readonly guard: CallGuard

  /**
   * Answers every operation
   */
  private readonly handler: GameHandler

  /**
   * Everyone connected right now
   */
  private readonly peers: Set<GamePeer>

  /**
   * The check for quiet connections, or null
   */
  private checking: Alarm | null

  /**
   * What the Master heard last, or null
   */
  private reported: GameServerInfo | null

  /**
   * @param settings limits, waits and addresses
   * @param feed the Master
   * @param authenticator decides who gets in
   * @param clock tells the time and runs the waits
   */
  private constructor(
    settings: GameSettings,
    feed: MasterFeed,
    authenticator: Authenticator,
    clock: Clock,
  ) {
    const configuration = GameConfiguration.of(settings)
    const herald = new Herald(feed, configuration.id)
    const changed = (): void => {
      this.loaded()
    }
    const peers = new Set<GamePeer>()
    const guard = new CallGuard(configuration, clock)
    const rooms = new Rooms(
      {
        /**
         * Limits and waits
         */
        configuration,
        /**
         * Runs every wait of every room
         */
        clock,
        /**
         * Reports to the Master
         */
        herald,
        /**
         * Compares tokens for rejoins
         */
        authenticator,
        /**
         * Posts the WebHooks
         */
        hooks:
          configuration.hooks === null
            ? null
            : new HookSender(configuration.hooks),
        /**
         * Encodes an event once for plain TCP clients
         */
        shared: configuration.sharedFrames ? new SharedFrames() : null,
      },
      changed,
    )

    this.rooms = rooms
    this.configuration = configuration
    this.feed = feed
    this.authenticator = authenticator
    this.clock = clock
    this.peers = peers
    this.guard = guard
    this.checking = null
    this.reported = null
    this.handler = new GameHandler({
      /**
       * Limits and waits
       */
      configuration,
      /**
       * Runs the hang ups
       */
      clock,
      /**
       * Where games live
       */
      rooms,
      /**
       * Reports to the Master
       */
      herald,
      /**
       * Checks tokens
       */
      authenticator,
      /**
       * Lets WebRPC calls through
       */
      guard,
      /**
       * Counted for the load level
       */
      peers,
      /**
       * Reports a new load
       */
      changed,
    })
  }

  /**
   * A Game Server with its own rooms and waits
   * @param settings limits, waits and addresses
   * @param feed the Master
   * @param authenticator decides who gets in
   * @param clock tells the time and runs the waits
   */
  public static of(
    settings: GameSettings,
    feed: MasterFeed,
    authenticator: Authenticator,
    clock: Clock = new WallClock(),
  ): GameServer {
    return new GameServer(settings, feed, authenticator, clock)
  }

  /**
   * What the Master knows about the server right now
   */
  public get info(): GameServerInfo {
    const configuration = this.configuration
    const capacity = configuration.peerCapacity
    const highest = GameConfiguration.LOAD_LEVELS - 1

    return {
      id: configuration.id,
      addresses: this.addresses(),
      protocols: configuration.protocols,
      priority: configuration.priority,
      loadLevel:
        capacity > 0
          ? Math.min(
              highest,
              Math.floor(
                (this.peers.size * GameConfiguration.LOAD_LEVELS) / capacity,
              ),
            )
          : 0,
      loadLevels: GameConfiguration.LOAD_LEVELS,
      state: 0,
      peerCount: this.peers.size,
      gameCount: this.rooms.size,
    }
  }

  /**
   * Announces the server to the Master and starts its checks
   */
  public start(): void {
    const configuration = this.configuration

    this.reported = this.info
    this.feed.register(this.reported)

    if (configuration.lastTouchLimit <= 0 || this.checking !== null) return

    this.checking = this.clock.every(configuration.checkInterval, (): void => {
      this.rooms.check()
    })
  }

  /**
   * Tells a Master that lost its state about the server and every game
   */
  public replicate(): void {
    this.reported = this.info
    this.feed.register(this.reported)

    for (const room of this.rooms.all()) {
      room.report(room.describe())
    }

    this.feed.replicated(this.configuration.id)
  }

  /**
   * A dispatcher with every Game Server operation
   */
  public dispatcher(): PacketDispatcher<GamePeer> {
    return PacketDispatcher.of<GamePeer>().add<GameHandler>(this.handler)
  }

  /**
   * What a TCP listener's connections need
   */
  public tcp(): ChannelSetup {
    return MessagePipeline.tcpServer(this.setup(true), this.options())
  }

  /**
   * What each connection of a reliable UDP listener needs
   */
  public udp(): ChannelSetup {
    return MessagePipeline.udpServer(this.setup(false), this.options())
  }

  /**
   * What a WebSocket listener's connections need
   * @param secure whether connections arrive over TLS
   */
  public webSocket(secure = false): ChannelSetup {
    return MessagePipeline.webSocketServer(this.setup(true), {
      ...this.options(),
      /**
       * Decides the transport clients are counted as
       */
      secure,
    })
  }

  /**
   * Adds the Game Server's handlers above the message layer
   * @param watched whether quiet connections are dropped
   */
  public setup(watched: boolean): ChannelSetup {
    return (channel: Channel): void => {
      const peer = GamePeer.of(channel, this.clock.now())
      const inactivity = this.configuration.inactivityTimeout

      if (watched && inactivity > 0) {
        channel.pipeline.addFirst<QuietWatch>(
          GameServer.idle,
          new QuietWatch(inactivity),
        )
      }

      channel.pipeline
        .addFirst<TouchHandler>(
          GameServer.touch,
          new TouchHandler(peer, this.clock),
        )
        .addLast<GameGate>(
          GameServer.gate,
          new GameGate(peer, this.clock, this.guard),
        )
        .addLast<BalancingCodec>(
          GameServer.codec,
          BalancingCodec.of(ServerRole.GAME),
        )
        .addLast<PacketDispatcher<GamePeer>>(
          GameServer.dispatcher,
          this.dispatcher(),
        )
    }
  }

  /**
   * Settings for the message layer under the Game Server
   */
  public options(): MessageServerOptions {
    return {
      /**
       * Stamps ping answers
       */
      clock: new StampClock(this.clock),
      /**
       * Reads the token of an init request
       */
      gate: (
        init: InitRequest,
        peer: PhotonPeer,
      ): Promise<ConnectionEncryption | null> => this.admit(init, peer),
    }
  }

  /**
   * Stops every wait and tells the Master the server is gone
   */
  public shutdown(): void {
    this.checking?.cancel()
    this.checking = null
    this.rooms.shutdown()

    for (const peer of this.peers) {
      peer.settle()
    }

    this.feed.unregister(this.configuration.id)
  }

  /**
   * What the token of an init request sets up, or null
   * @param init how the client introduced itself
   * @param photon the connection
   */
  private async admit(
    init: InitRequest,
    photon: PhotonPeer,
  ): Promise<ConnectionEncryption | null> {
    const verdict = await this.authenticator.admit(init, photon)
    if (verdict === null) return null
    if (verdict.token === null) {
      return ConnectionEncryption.refused(
        verdict.refusal ?? Refusal.unreadableToken(),
      )
    }

    const encryption = photon.encryption(verdict.token.encryptionData)
    if (encryption.refusal !== null) return encryption

    const peer = GamePeer.of(photon.channel, this.clock.now())
    peer.token = verdict.token
    peer.admitted = true

    return encryption
  }

  /**
   * Tells the Master if load or counts changed
   */
  private loaded(): void {
    const last = this.reported
    if (last === null) return

    const info = this.info
    const same =
      last.loadLevel === info.loadLevel &&
      last.peerCount === info.peerCount &&
      last.gameCount === info.gameCount
    if (same) return

    this.reported = info
    this.feed.load(info)
  }

  /**
   * How clients reach the server on each transport
   */
  private addresses(): Readonly<Record<number, ServerAddress>> {
    const configuration = this.configuration
    const addresses: Record<number, ServerAddress> = {}

    if (configuration.udpPort !== null) {
      addresses[ConnectionProtocol.UDP] = this.address(
        '',
        configuration.udpPort,
      )
    }

    if (configuration.tcpPort !== null) {
      addresses[ConnectionProtocol.TCP] = this.address(
        '',
        configuration.tcpPort,
      )
    }

    if (configuration.webSocketPort !== null) {
      addresses[ConnectionProtocol.WEB_SOCKET] = this.address(
        'ws://',
        configuration.webSocketPort,
      )
    }

    if (configuration.secureWebSocketPort !== null) {
      addresses[ConnectionProtocol.WEB_SOCKET_SECURE] = {
        ipv4: null,
        ipv6: null,
        hostname:
          configuration.hostname === null
            ? null
            : `wss://${configuration.hostname}:${String(configuration.secureWebSocketPort)}`,
      }
    }

    return addresses
  }

  /**
   * The server's address on one port in every form
   * @param scheme what goes before the host
   * @param port port clients reach
   */
  private address(scheme: string, port: number): ServerAddress {
    const configuration = this.configuration
    const suffix = `:${String(port)}`

    return {
      ipv4: `${scheme}${configuration.address}${suffix}`,
      ipv6:
        configuration.addressV6 === null
          ? null
          : `${scheme}[${configuration.addressV6}]${suffix}`,
      hostname:
        configuration.hostname === null
          ? null
          : `${scheme}${configuration.hostname}${suffix}`,
    }
  }
}
