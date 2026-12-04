import {
  Cluster,
  DatagramBootstrap,
  Gateway,
  HttpObjectAggregator,
  HttpServerCodec,
  ServerBootstrap,
  ShardLink,
  ShardMap,
  ShutdownEvent,
  WebSocketServerProtocolHandler,
  WorkerGroup,
  WorkerPool,
  type Channel,
  type ShardPeer,
} from '@netifyjs/netify'

import { PacketDispatcher, when, type Session } from '../../../src/index.ts'
import {
  BlueBox,
  type ExtensionRequest,
  ExtensionResponse,
  type LoginAttempt,
  LoginVerdict,
  type Member,
  MessageRecipientMode,
  Privilege,
  SfsObject,
  ShardBalancer,
  SmartFox2X,
  type SmartFox2XCodec,
  UdpGateway,
  WebHandler,
  WebSocketBridge,
  type ZoneConfig,
  Zones,
  extension,
} from '../../../src/smartfox/x2/index.ts'

/**
 * What travels with a player the lobby sends to a game
 */
type Origin = {
  /**
   * Who they are
   */
  readonly name: string

  /**
   * Shard that sent them
   */
  readonly shard: number
}

const port = Number(Bun.env['PORT'])
const web = Number(Bun.env['WEB'])
const apart = Bun.env['LAYOUT'] === 'ports'
const ports: number[] =
  Bun.env['PEERS'] === undefined
    ? []
    : (JSON.parse(Bun.env['PEERS']) as number[])

const link =
  ports.length === 0
    ? await ShardLink.open()
    : await ShardLink.open({
        /**
         * Which of the peers this process is
         */
        id: Number(Bun.env['SHARD']),
        /**
         * Every shard on its own loopback port
         */
        peers: ports.map((peer: number): ShardPeer => ({
          hostname: '127.0.0.1',
          port: peer,
        })),
        /**
         * Shared by every shard
         */
        secret: Bun.env['SECRET'] ?? '',
      })

const shards = new ShardMap({
  /**
   * One slot per shard
   */
  count: link.count,
  /**
   * Shard 0 listens here
   */
  port,
})
const gateway = Bun.env['GATEWAY'] === '1' ? new Gateway(link) : null
const pool =
  Bun.env['POOL'] === '1'
    ? new WorkerPool<string, string>({
        /**
         * Burns a little CPU per job
         */
        script: `${import.meta.dir}/../hasher/index.ts`,
        /**
         * One thread is plenty
         */
        workers: 1,
      })
    : null
const balancer = apart
  ? ShardBalancer.of({
      /**
       * Connects the shards
       */
      link,
      /**
       * Gives each shard its port
       */
      shards,
      /**
       * Every shard is on this machine
       */
      host: '127.0.0.1',
      /**
       * Where the lobby sends players
       */
      zone: 'game',
      /**
       * Notes which shard sent the player
       * @param name who's being sent
       */
      state: (name: string): Origin => ({ name, shard: link.id }),
      /**
       * Lets the player in and says where they came from
       * @param attempt what the client sent
       * @param state what travelled with them
       */
      admit: (attempt: LoginAttempt, state: unknown): LoginVerdict =>
        LoginVerdict.accept(
          attempt.name,
          null,
          SfsObject.of().putInt('from', (state as Origin).shard),
        ),
    })
  : null

/**
 * Lets guests in, and members once their password is hashed
 * @param attempt what the client sent
 */
const members = async (attempt: LoginAttempt): Promise<LoginVerdict> => {
  if (attempt.password === '') return LoginVerdict.accept()

  const secret = pool === null ? 'secret' : await pool.run('secret')
  return attempt.matches(secret)
    ? LoginVerdict.accept(attempt.name, Privilege.MODERATOR)
    : LoginVerdict.refuse(3, [attempt.name])
}

const zone: ZoneConfig = {
  /**
   * One room to chat in
   */
  rooms: [
    {
      /**
       * Shown in the room list
       */
      name: 'Lobby',
    },
  ],
  /**
   * Lost players get a while to come back
   */
  reconnectionSeconds: 30,
  /**
   * Handed off players first, then guests and members
   */
  authenticator: balancer === null ? members : balancer.authenticator(members),
  /**
   * Sends cluster requests to the shard the game zone lives on
   */
  ...(balancer === null ? {} : { cluster: balancer.cluster }),
}

const smartfox = SmartFox2X.server()
const dispatcher = PacketDispatcher.of<Member>()

/**
 * The pipeline every player gets
 * @param channel a new connection
 */
const setup = (channel: Channel): void => {
  channel.pipeline
    .addLast<SmartFox2XCodec>('smartfox', smartfox.codec())
    .addLast<PacketDispatcher<Member>>('game', dispatcher)
}

const zones = Zones.of(
  smartfox,
  Object.fromEntries(
    ['lobby', 'game', 'z0', 'z1', 'z2', 'z3', 'z4', 'z5'].map(
      (name: string): [string, ZoneConfig] => [name, zone],
    ),
  ),
  {
    /**
     * Connects the shards
     */
    link,
    /**
     * By the map with a port per shard, by the zone's number otherwise
     */
    placement: apart
      ? shards
      : (name: string): number => (Number(name.slice(1)) || 0) % link.count,
    /**
     * Moved sessions get the same pipeline
     */
    setup,
    /**
     * Shares room broadcasts if asked to
     */
    ...(gateway === null ? {} : { gateway }),
  },
)

const udp = new UdpGateway(smartfox, zones, {
  /**
   * Connects the shards
   */
  link,
})

/**
 * Requests the tests use to see where things run
 * @class
 */
class Probe {
  /**
   * Says which shard a connection landed on
   * @param session the connection
   */
  @extension('front')
  public front(session: Session<Member>): void {
    session.send(ExtensionResponse.of('front', Probe.here()))
  }

  /**
   * Says which shard a logged in user's zone runs on
   * @param session the connection
   */
  @extension('where')
  public where(session: Session<Member>): void {
    if (session.user === null) return

    session.send(
      ExtensionResponse.of(
        'where',
        Probe.here().putInt('front', zones.frontOf(session.channel)),
      ),
    )
  }

  /**
   * Says how many broadcasts this shard published once for every shard
   * @param session the connection
   */
  @extension('stats')
  public stats(session: Session<Member>): void {
    session.send(
      ExtensionResponse.of(
        'stats',
        SfsObject.of().putInt('published', gateway?.stats.published ?? -1),
      ),
    )
  }

  /**
   * Sends a notice from the server to a user's zone or to a room group
   * @param session the connection
   * @param packet the text and the group, if any
   */
  @extension('shout')
  public shout(session: Session<Member>, packet: ExtensionRequest): void {
    const member = session.user
    if (member === null) return

    const group = packet.params.getUtfString('group') ?? null
    zones
      .zoneOf(member)
      .chat.moderatorMessage(
        null,
        group === null
          ? MessageRecipientMode.TO_ZONE
          : MessageRecipientMode.TO_GROUP,
        group,
        packet.params.getUtfString('text') ?? '',
      )
  }

  /**
   * Puts a connection on the game's own news topic
   * @param session the connection
   */
  @extension('tune')
  public tune(session: Session<Member>): void {
    gateway?.subscribe(session.channel, 'news')
    session.send(ExtensionResponse.of('tune', SfsObject.of()))
  }

  /**
   * Publishes a request's parameters on the news topic
   * @param session the connection
   * @param packet what to publish
   */
  @extension('news')
  public news(session: Session<Member>, packet: ExtensionRequest): void {
    const bytes = smartfox.encode(ExtensionResponse.of('news', packet.params))
    if (bytes !== null) gateway?.publish('news', bytes)
  }

  /**
   * Sends a message back as a datagram
   * @param session the connection
   * @param packet what to send back
   */
  @extension('echo')
  public echo(session: Session<Member>, packet: ExtensionRequest): void {
    udp.send(session.channel, ExtensionResponse.of('echo', packet.params))
  }

  /**
   * Answers once a pool job is done
   * @param session the connection
   * @param packet what to send back
   */
  @extension('slow')
  public async slow(
    session: Session<Member>,
    packet: ExtensionRequest,
  ): Promise<void> {
    await pool?.run('slow')
    session.send(ExtensionResponse.of('slow', packet.params))
  }

  /**
   * Hangs up once the server is stopping
   * @param session the connection
   */
  @when<ShutdownEvent>(ShutdownEvent)
  public async stopping(session: Session<Member>): Promise<void> {
    await session.close()
  }

  /**
   * This shard and its process
   */
  private static here(): SfsObject {
    return SfsObject.of().putInt('shard', link.id).putInt('pid', process.pid)
  }
}

zones.serve(dispatcher).add<Probe>(new Probe())

const bluebox = BlueBox.of({
  /**
   * Tunnelled players get the same pipeline
   */
  setup,
  /**
   * Connects the shards
   */
  link,
  /**
   * Short enough to see a poll come back empty, unless a test wants to wait
   */
  hold: Number(Bun.env['HOLD'] ?? 300),
})

const server = await new ServerBootstrap()
  .options({
    /**
     * Shared unless every shard has its own port
     */
    reusePort: !apart,
  })
  .childHandler(setup)
  .bind({
    /**
     * This machine only
     */
    hostname: '127.0.0.1',
    /**
     * The shared port, or this shard's own
     */
    port: apart ? shards.portOf(link.id) : port,
  })

const pages = await new ServerBootstrap()
  .options({
    /**
     * Shared unless every shard has its own port
     */
    reusePort: !apart,
  })
  .childHandler((channel: Channel): void => {
    channel.pipeline
      .addLast<HttpServerCodec>('http', new HttpServerCodec())
      .addLast<HttpObjectAggregator>('body', new HttpObjectAggregator(65_536))
      .addLast<WebHandler>(
        'web',
        new WebHandler({
          /**
           * Where tunnelled players live
           */
          bluebox,
          /**
           * Finds the session a key is for
           */
          sessions: zones,
        }),
      )
      .addLast<WebSocketServerProtocolHandler>(
        'websocket',
        new WebSocketServerProtocolHandler(WebSocketBridge.path),
      )
      .addLast<WebSocketBridge>('bridge', new WebSocketBridge(setup))
  })
  .bind({
    /**
     * This machine only
     */
    hostname: '127.0.0.1',
    /**
     * The shared port, or this shard's own
     */
    port: apart ? web + link.id : web,
  })

const datagrams =
  Bun.env['UDP'] !== undefined && link.id === 0
    ? await new DatagramBootstrap().handler<UdpGateway>(udp).bind({
        /**
         * This machine only
         */
        hostname: '127.0.0.1',
        /**
         * Only one shard can hold it
         */
        port: Number(Bun.env['UDP']),
      })
    : null

/**
 * Lets players go and frees everything
 */
const stop = async (): Promise<void> => {
  const closing = Promise.all([
    server.shutdownGracefully(2000),
    pages.shutdownGracefully(2000),
  ])

  await bluebox.shutdown()
  await zones.shutdown()
  await balancer?.drain()
  await closing
  await datagrams?.close()
  gateway?.close()
  await pool?.close()
  await link.close()
}

if (Bun.isMainThread) Cluster.onStop(stop)
else WorkerGroup.onStop(stop)

Cluster.ready()
