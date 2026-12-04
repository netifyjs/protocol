import {
  Bootstrap,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type ChannelSetup,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  BalancingCodec,
  CreateGameRequest,
  JoinGameRequest,
  PacketAdapter,
  PingRequest,
  PingResponse,
  ReplyAdapter,
  RoomOptions,
  ServerRole,
} from '../../../src/photon/balancing/index.ts'
import {
  PhotonHashtable,
  PhotonValue,
} from '../../../src/photon/binary/index.ts'
import {
  type EncryptionData,
  SealedTokenCodec,
  TokenAuthority,
} from '../../../src/photon/crypto/index.ts'
import {
  EnetClient,
  type EnetOptions,
  EnetServer,
} from '../../../src/photon/enet/index.ts'
import {
  type Alarm,
  type Clock,
  GameServer,
  type GameSettings,
  TokenAuthenticator,
} from '../../../src/photon/game/index.ts'
import { PhotonPeer } from '../../../src/photon/message/peer/index.ts'
import { MessagePipeline } from '../../../src/photon/message/pipeline/index.ts'
import type {
  GameServerInfo,
  GameUpdate,
  MasterFeed,
} from '../../../src/photon/registry/index.ts'
import {
  Subprotocol,
  type SubprotocolName,
} from '../../../src/photon/websocket/subprotocol/index.ts'
import { type Certificate, Certificates } from '../certificate/index.ts'

/**
 * A task a hand-moved clock still has to run
 */
type Pending = {
  /**
   * Clock time it's due in ms
   */
  at: number

  /**
   * Ms before it runs again, or 0
   */
  readonly period: number

  /**
   * What to run
   */
  readonly task: () => void
}

/**
 * A clock that moves only on request
 * @class
 */
export class ManualClock implements Clock {
  /**
   * Clock time in ms
   */
  private time: number

  /**
   * Tasks that haven't run
   */
  private pending: Pending[]

  /**
   * Starts at a round time with nothing to run
   */
  public constructor() {
    this.time = 1_000_000
    this.pending = []
  }

  /**
   * Clock time in ms
   */
  public now(): number {
    return this.time
  }

  /**
   * Runs a task once the clock has moved far enough
   * @param delay how far in ms
   * @param task what to run
   */
  public after(delay: number, task: () => void): Alarm {
    return this.schedule(delay, 0, task)
  }

  /**
   * Runs a task each time the clock has moved one period on
   * @param period ms between runs
   * @param task what to run
   */
  public every(period: number, task: () => void): Alarm {
    return this.schedule(period, period, task)
  }

  /**
   * Moves the clock and runs what came due
   * @param time how far in ms
   */
  public advance(time: number): void {
    this.time += time

    const due = this.pending.filter(
      (entry: Pending): boolean => entry.at <= this.time,
    )
    this.pending = this.pending.filter(
      (entry: Pending): boolean => entry.at > this.time || entry.period > 0,
    )

    for (const entry of due) {
      entry.at += entry.period
      entry.task()
    }
  }

  /**
   * Files a task and gives the way to call it off
   * @param delay ms before its first run
   * @param period ms before it runs again, or 0
   * @param task what to run
   */
  private schedule(delay: number, period: number, task: () => void): Alarm {
    const entry: Pending = { at: this.time + delay, period, task }
    this.pending.push(entry)

    return {
      cancel: (): void => {
        this.pending = this.pending.filter(
          (other: Pending): boolean => other !== entry,
        )
      },
    }
  }
}

/**
 * A Master that only writes down what it hears
 * @class
 */
export class Ledger implements MasterFeed {
  /**
   * Servers that announced themselves
   */
  public readonly servers: GameServerInfo[]

  /**
   * Load reports in order
   */
  public readonly loads: GameServerInfo[]

  /**
   * Names of games reported gone
   */
  public readonly removed: string[]

  /**
   * How often a server said it reported every game again
   */
  public replications: number

  /**
   * Game reports nobody has read yet
   */
  private updates: GameUpdate[]

  /**
   * Starts empty
   */
  public constructor() {
    this.servers = []
    this.loads = []
    this.removed = []
    this.replications = 0
    this.updates = []
  }

  /**
   * Notes a server
   * @param server who's reporting
   */
  public register(server: GameServerInfo): void {
    this.servers.push(server)
  }

  /**
   * Notes a load report
   * @param server who's reporting
   */
  public load(server: GameServerInfo): void {
    this.loads.push(server)
  }

  /**
   * Notes a game report
   * @param _serverId who's reporting
   * @param update what changed
   */
  public update(_serverId: string, update: GameUpdate): void {
    this.updates.push(update)
  }

  /**
   * Notes a game that's gone
   * @param _serverId who's reporting
   * @param _application application the game belonged to
   * @param _version version of that application
   * @param game name of the game
   */
  public remove(
    _serverId: string,
    _application: string,
    _version: string,
    game: string,
  ): void {
    this.removed.push(game)
  }

  /**
   * Counts a finished replication
   */
  public replicated(): void {
    this.replications += 1
  }

  /**
   * Forgets every server
   */
  public unregister(): void {
    this.servers.length = 0
  }

  /**
   * Takes the unread reports about one game
   * @param game name of the game
   */
  public about(game: string): GameUpdate[] {
    const taken = this.updates.filter(
      (update: GameUpdate): boolean => update.game === game,
    )
    this.updates = this.updates.filter(
      (update: GameUpdate): boolean => update.game !== game,
    )

    return taken
  }
}

/**
 * Things that arrived, handed out in order to whoever asks
 * @class
 */
class Tray<T> {
  /**
   * Arrivals nobody has asked for yet
   */
  private readonly held: T[]

  /**
   * Callers waiting for an arrival
   */
  private readonly waiting: ((item: T) => void)[]

  /**
   * Starts empty
   */
  public constructor() {
    this.held = []
    this.waiting = []
  }

  /**
   * Hands an arrival to whoever waits, or keeps it
   * @param item what arrived
   */
  public put(item: T): void {
    const waiter = this.waiting.shift()
    if (waiter === undefined) this.held.push(item)
    else waiter(item)
  }

  /**
   * The next arrival
   */
  public next(): Promise<T> {
    const held = this.held.shift()
    if (held !== undefined) return Promise.resolve<T>(held)

    return new Promise<T>((resolve: (item: T) => void): void => {
      this.waiting.push(resolve)
    })
  }
}

/**
 * Keeps what a client reads, typed packets apart from the rest
 * @class
 */
export class Inbox extends InboundHandlerAdapter {
  /**
   * Typed packets
   */
  private readonly packets: Tray<PacketAdapter>

  /**
   * Messages the message layer handed up itself
   */
  private readonly signals: Tray<object>

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.packets = new Tray<PacketAdapter>()
    this.signals = new Tray<object>()
  }

  /**
   * Sorts one arrival
   * @param _context the connection
   * @param message a typed packet or something from the message layer
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    if (message instanceof PacketAdapter) this.packets.put(message)
    else if (typeof message === 'object' && message !== null) {
      this.signals.put(message)
    }
  }

  /**
   * The next typed packet
   */
  public next(): Promise<PacketAdapter> {
    return this.packets.next()
  }

  /**
   * The next init answer or key exchange answer
   */
  public signal(): Promise<object> {
    return this.signals.next()
  }
}

/**
 * One client of a Game Server
 * @class
 */
export class Player {
  /**
   * The connection
   */
  public readonly channel: Channel

  /**
   * What the client has read
   */
  private readonly inbox: Inbox

  /**
   * @param channel the connection
   * @param inbox what the client has read
   */
  public constructor(channel: Channel, inbox: Inbox) {
    this.channel = channel
    this.inbox = inbox
  }

  /**
   * Sends a packet
   * @param packet what to send
   */
  public async send(packet: PacketAdapter): Promise<void> {
    await this.channel.writeAndFlush(packet)
  }

  /**
   * The next packet the server sends
   */
  public next(): Promise<PacketAdapter> {
    return this.inbox.next()
  }

  /**
   * The next few packets the server sends
   * @param count how many
   */
  public async take(count: number): Promise<PacketAdapter[]> {
    const packets: PacketAdapter[] = []
    while (packets.length < count) {
      packets.push(await this.inbox.next())
    }

    return packets
  }

  /**
   * Sends a packet and gives the next one the server sends
   * @param packet what to send
   */
  public async ask(packet: PacketAdapter): Promise<PacketAdapter> {
    await this.send(packet)
    return this.inbox.next()
  }

  /**
   * Whether a ping's answer is the next thing the server sends
   */
  public async idle(): Promise<boolean> {
    return (await this.ask(PingRequest.of())) instanceof PingResponse
  }

  /**
   * Swaps Diffie-Hellman keys with the server
   */
  public async encrypt(): Promise<void> {
    const peer = PhotonPeer.of(this.channel)
    if (peer === null) throw new Error('Connection has no message layer')

    await this.channel.writeAndFlush(peer.negotiate())
    await this.inbox.signal()
  }
}

/**
 * A Game Server on loopback with a hand-moved clock and a note-taking Master
 * @class
 */
export class Arcade {
  /**
   * Timing that keeps UDP quick
   */
  private static readonly QUICK: EnetOptions = {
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
  }

  /**
   * Moves only on request
   */
  public readonly clock: ManualClock

  /**
   * What the Master heard
   */
  public readonly feed: Ledger

  /**
   * Seals and opens the tokens
   */
  public readonly authority: TokenAuthority

  /**
   * The server under test
   */
  public readonly game: GameServer

  /**
   * Every listener that was opened
   */
  private readonly listeners: ServerChannel[]

  /**
   * The TCP listener, or null
   */
  private tcp: ServerChannel | null

  /**
   * The WebSocket listener, or null
   */
  private web: ServerChannel | null

  /**
   * The WebSocket listener behind TLS, or null
   */
  private sealed: ServerChannel | null

  /**
   * The UDP listener, or null
   */
  private udp: EnetServer | null

  /**
   * @param settings how the server is set up
   */
  private constructor(settings: GameSettings) {
    this.clock = new ManualClock()
    this.feed = new Ledger()
    this.authority = new TokenAuthority(
      new SealedTokenCodec('token key', 'hmac key'),
      'NS:test',
      1800,
      (): number => this.clock.now(),
    )
    this.game = GameServer.of(
      settings,
      this.feed,
      new TokenAuthenticator(this.authority),
      this.clock,
    )
    this.listeners = []
    this.tcp = null
    this.web = null
    this.sealed = null
    this.udp = null
  }

  /**
   * A started Game Server
   * @param settings how the server is set up
   */
  public static open(settings: GameSettings = {}): Arcade {
    const arcade = new Arcade(settings)
    arcade.game.start()

    return arcade
  }

  /**
   * Adds the packet codec and an inbox to a client connection
   * @param inbox collects what the client reads
   */
  private static collecting(inbox: Inbox): ChannelSetup {
    return (channel: Channel): void => {
      channel.pipeline
        .addLast<BalancingCodec>('codec', BalancingCodec.of(ServerRole.GAME))
        .addLast<Inbox>('inbox', inbox)
    }
  }

  /**
   * A token as the Name Server or Master would hand it out
   * @param userId who the token is for
   * @param encryptionData secrets of a client that authenticated once, or null
   */
  public ticket(
    userId: string,
    encryptionData: EncryptionData | null = null,
  ): PhotonValue {
    return PhotonValue.string(
      this.authority.seal(
        this.authority.issue({
          ...(encryptionData === null ? {} : { encryptionData }),
          /**
           * One game for every test
           */
          applicationId: 'app',
          /**
           * One version for every test
           */
          applicationVersion: '1.0',
          /**
           * Who's playing
           */
          userId,
        }),
        false,
      ),
    )
  }

  /**
   * A TCP client that hasn't shown a token with an operation
   * @param token token for the init request, or null
   */
  public async knock(token: PhotonValue | null = null): Promise<Player> {
    const inbox = new Inbox()
    const server = await this.listening()
    const channel = await new Bootstrap()
      .handler(
        MessagePipeline.tcpClient(
          {
            /**
             * Protocol 1.8 on the wire
             */
            protocol: Subprotocol.GP_BINARY_V18,
            /**
             * Any id does
             */
            application: 'app',
            /**
             * Logs the client in, or null
             */
            token,
          },
          Arcade.collecting(inbox),
        ),
      )
      .connect({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Port the TCP listener got
         */
        port: server.port,
      })

    await inbox.signal()
    return new Player(channel, inbox)
  }

  /**
   * An authenticated TCP client
   * @param userId who's playing
   * @param token token to show instead of a fresh one, or null
   */
  public async dial(
    userId: string,
    token: PhotonValue | null = null,
  ): Promise<Player> {
    return this.login(await this.knock(), token ?? this.ticket(userId))
  }

  /**
   * An authenticated client over a WebSocket
   * @param userId who's playing
   * @param protocol what the frames carry
   * @param secure whether the connection runs over TLS
   */
  public async browse(
    userId: string,
    protocol: SubprotocolName = Subprotocol.JSON,
    secure = false,
  ): Promise<Player> {
    const inbox = new Inbox()
    const server = secure ? await this.sealing() : await this.serving()
    const scheme = secure ? 'wss' : 'ws'
    const bootstrap = new Bootstrap()
    if (secure) {
      bootstrap.options({
        /**
         * Takes whatever certificate the server shows
         */
        tls: { rejectUnauthorized: false },
      })
    }

    const channel = await bootstrap
      .handler(
        MessagePipeline.webSocketClient(
          `${scheme}://127.0.0.1:${String(server.port)}`,
          {
            /**
             * What the frames carry
             */
            protocol,
            /**
             * Any id does
             */
            application: 'app',
          },
          Arcade.collecting(inbox),
          {
            /**
             * Decides the transport the client counts itself as
             */
            secure,
          },
        ),
      )
      .connect({
        /**
         * Loopback only
         */
        hostname: '127.0.0.1',
        /**
         * Port the WebSocket listener got
         */
        port: server.port,
      })

    await inbox.signal()
    return this.login(new Player(channel, inbox), this.ticket(userId))
  }

  /**
   * An authenticated client over reliable UDP
   * @param userId who's playing
   */
  public async beam(userId: string): Promise<Player> {
    const inbox = new Inbox()
    const server = await this.beaming()
    const client = await EnetClient.connect({
      ...Arcade.QUICK,
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Port the UDP listener got
       */
      port: server.port,
      /**
       * The message layer, the codec and an inbox
       */
      setup: MessagePipeline.udpClient(
        {
          /**
           * Protocol 1.8 on the wire
           */
          protocol: Subprotocol.GP_BINARY_V18,
          /**
           * Any id does
           */
          application: 'app',
        },
        Arcade.collecting(inbox),
      ),
    })

    await inbox.signal()
    return this.login(new Player(client.channel, inbox), this.ticket(userId))
  }

  /**
   * Stops the server and every listener
   */
  public async close(): Promise<void> {
    this.game.shutdown()

    for (const listener of this.listeners) {
      await listener.close()
    }

    await this.udp?.shutdown()
  }

  /**
   * Shows a token with an authenticate operation
   * @param player who's logging in
   * @param token what to show
   */
  private async login(player: Player, token: PhotonValue): Promise<Player> {
    const answer = await player.ask(AuthenticateRequest.token(token))
    if (!(answer instanceof AuthenticateResponse) || !answer.succeeded) {
      throw new Error('Login failed')
    }

    return player
  }

  /**
   * Binds a listener on loopback and remembers it
   * @param setup what its connections need
   * @param certificate key and certificate for TLS, or null
   */
  private async bind(
    setup: ChannelSetup,
    certificate: Certificate | null = null,
  ): Promise<ServerChannel> {
    const bootstrap = new ServerBootstrap()
    if (certificate !== null) {
      bootstrap.options({
        /**
         * A certificate no authority signed
         */
        tls: certificate,
      })
    }

    const listener = await bootstrap.childHandler(setup).bind({
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Any free port
       */
      port: 0,
    })
    this.listeners.push(listener)

    return listener
  }

  /**
   * The TCP listener, opened on first use
   */
  private async listening(): Promise<ServerChannel> {
    this.tcp ??= await this.bind(this.game.tcp())
    return this.tcp
  }

  /**
   * The WebSocket listener, opened on first use
   */
  private async serving(): Promise<ServerChannel> {
    this.web ??= await this.bind(this.game.webSocket())
    return this.web
  }

  /**
   * The WebSocket listener behind TLS, opened on first use
   */
  private async sealing(): Promise<ServerChannel> {
    this.sealed ??= await this.bind(
      this.game.webSocket(true),
      await Certificates.selfSigned(),
    )
    return this.sealed
  }

  /**
   * The UDP listener, opened on first use
   */
  private async beaming(): Promise<EnetServer> {
    this.udp ??= await EnetServer.bind({
      ...Arcade.QUICK,
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Any free port
       */
      port: 0,
      /**
       * The Game Server over reliable UDP
       */
      setup: this.game.udp(),
    })
    return this.udp
  }
}

/**
 * A request that makes a room
 * @param name name of the room
 * @param flags room option bits
 * @param properties room properties, or null
 * @param playerTtl how long seats are kept in ms
 * @param emptyRoomTtl how long the empty room stays in ms
 * @param expectedUsers user ids to keep a seat for, or null
 * @param plugins plugins to ask for, or null
 */
export const founding = (
  name: string,
  flags = 0,
  properties: PhotonHashtable | null = null,
  playerTtl = 0,
  emptyRoomTtl = 0,
  expectedUsers: readonly string[] | null = null,
  plugins: readonly string[] | null = null,
): CreateGameRequest =>
  CreateGameRequest.of(
    name,
    null,
    expectedUsers,
    null,
    null,
    false,
    RoomOptions.flagged(
      properties ?? PhotonHashtable.of(),
      flags,
      playerTtl,
      emptyRoomTtl,
      plugins,
    ),
  )

/**
 * Puts players in a new room and reads away their join traffic
 * @param request makes the room
 * @param players the creator first, then the joiners
 */
export const seat = async (
  request: CreateGameRequest,
  ...players: readonly Player[]
): Promise<void> => {
  for (const [index, player] of players.entries()) {
    await player.send(
      index === 0 ? request : JoinGameRequest.of(request.roomName ?? ''),
    )
    await player.take(2)

    for (const earlier of players.slice(0, index)) {
      await earlier.next()
    }
  }
}

/**
 * A table with one text key
 * @param key the key
 * @param value what it holds
 */
export const single = (key: string, value: PhotonValue): PhotonHashtable =>
  PhotonHashtable.of().set(PhotonValue.string(key), value)

/**
 * The return code and debug message of an answer
 * @param packet what the server answered
 */
export const verdict = (packet: PacketAdapter): [number, string | null] =>
  packet instanceof ReplyAdapter
    ? [packet.returnCode, packet.debugMessage]
    : [0, 'not a reply']
