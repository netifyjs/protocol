import {
  Cluster,
  Gateway,
  HttpObjectAggregator,
  HttpServerCodec,
  ServerBootstrap,
  ShardLink,
  ShardMap,
  WorkerGroup,
  type Channel,
} from '@netifyjs/netify'

import { PacketDispatcher, type Session } from '../../../src/index.ts'
import {
  BlueBox,
  type LoginAttempt,
  LoginVerdict,
  RawReply,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  WebHandler,
  type ZoneOptions,
  Zones,
  raw,
} from '../../../src/smartfox/pro/index.ts'

const port = Number(Bun.env['PORT'])
const web = Number(Bun.env['WEB'])
const apart = Bun.env['LAYOUT'] === 'ports'

const link = await ShardLink.open()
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

const zone: ZoneOptions = {
  /**
   * One room to chat in
   */
  rooms: [
    {
      /**
       * Shown in the room list
       */
      name: 'Lobby',
      /**
       * Most players inside
       */
      maxUsers: 10,
    },
  ],
  /**
   * Guests, and members who know the password
   * @param attempt what the client sent
   */
  authenticator: (attempt: LoginAttempt): LoginVerdict =>
    attempt.password === '' || attempt.matches('secret')
      ? LoginVerdict.accept(attempt.name)
      : LoginVerdict.refuse('Password is wrong'),
}

const smartfox = SmartFoxPro.server()
const dispatcher = PacketDispatcher.of<User>()

/**
 * The pipeline every player gets
 * @param channel a new connection
 */
const setup = (channel: Channel): void => {
  channel.pipeline
    .addLast<SmartFoxProCodec>('smartfox', smartfox.codec())
    .addLast<PacketDispatcher<User>>('game', dispatcher)
}

const zones = Zones.of(
  smartfox,
  Object.fromEntries(
    ['game', 'z0', 'z1', 'z2', 'z3', 'z4', 'z5'].map(
      (name: string): [string, ZoneOptions] => [name, zone],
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

/**
 * A request the tests use to see where things run
 * @class
 */
class Probe {
  /**
   * Says which shard a user's zone runs on and where their client is
   * @param session the connection
   */
  @raw('where')
  public where(session: Session<User>): void {
    session.send(
      RawReply.of([
        'where',
        String(link.id),
        String(zones.frontOf(session.channel)),
        String(process.pid),
      ]),
    )
  }

  /**
   * Says how many broadcasts this shard published once for every shard
   * @param session the connection
   */
  @raw('stats')
  public stats(session: Session<User>): void {
    session.send(RawReply.of(['stats', String(gateway?.stats.published ?? -1)]))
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
        'bluebox',
        new WebHandler({
          /**
           * Where tunnelled players live
           */
          bluebox,
        }),
      )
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
  await closing
  gateway?.close()
  await link.close()
}

if (Bun.isMainThread) Cluster.onStop(stop)
else WorkerGroup.onStop(stop)

Cluster.ready()
