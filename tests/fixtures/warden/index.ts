import {
  Cluster,
  ServerBootstrap,
  ShardLink,
  type Channel,
} from '@netifyjs/netify'

import { PacketDispatcher, type Session } from '../../../src/index.ts'
import {
  RawReply,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  Zones,
  raw,
} from '../../../src/smartfox/pro/index.ts'
import { RemoteCounters } from '../counting/index.ts'

const link = await ShardLink.open()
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
  {
    /**
     * A zone that counts swearing in a store
     */
    game: {
      /**
       * Kicked players go at once
       */
      kickDelay: 10,
      /**
       * Two warnings for a listed word, then out
       */
      filter: {
        /**
         * What to look for
         */
        words: ['darn'],
        /**
         * Lines with it go nowhere
         */
        mode: 'remove',
        /**
         * Offenders climb the ladder
         */
        punish: true,
        /**
         * Warnings before a kick
         */
        warnings: 2,
        /**
         * The first kick is a ban
         */
        banAfter: 0,
      },
      /**
       * Counts live in a service every server shares
       */
      counters: new RemoteCounters(Bun.env['STORE'] ?? ''),
    },
  },
  {
    /**
     * Connects the shards
     */
    link,
    /**
     * The zone lives on shard 1
     */
    placement: (): number => 1,
    /**
     * Moved sessions get the same pipeline
     */
    setup,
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
      ]),
    )
  }
}

zones.serve(dispatcher).add<Probe>(new Probe())

const server = await new ServerBootstrap()
  .options({
    /**
     * Every shard takes connections on the one port
     */
    reusePort: true,
  })
  .childHandler(setup)
  .bind({
    /**
     * This machine only
     */
    hostname: '127.0.0.1',
    /**
     * The shared port
     */
    port: Number(Bun.env['PORT']),
  })

Cluster.onStop(async (): Promise<void> => {
  const closing = server.shutdownGracefully(2000)

  await zones.shutdown()
  await closing
  await link.close()
})

Cluster.ready()
