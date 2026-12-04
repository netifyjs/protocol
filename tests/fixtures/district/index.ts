import {
  Cluster,
  Gateway,
  ShardLink,
  type ShardPeer,
  WorkerGroup,
  WorkerPool,
} from '@netifyjs/netify'

import { CustomAuthenticationType } from '../../../src/photon/balancing/code/authentication/index.ts'
import {
  type PooledAttempt,
  PooledProvider,
} from '../../../src/photon/cluster/pooled/index.ts'
import type {
  PhotonConfig,
  RoleName,
  TransportPorts,
} from '../../../src/photon/server/config/index.ts'
import type { WebHookSettings } from '../../../src/photon/hooks/settings/index.ts'
import { PhotonServer } from '../../../src/photon/server/host/index.ts'

/**
 * What one shard tells a test about itself
 */
export type Report = {
  /**
   * Which shard answered
   */
  readonly shard: number

  /**
   * Process the shard runs in
   */
  readonly pid: number

  /**
   * Names of the rooms that live here
   */
  readonly rooms: readonly string[]

  /**
   * Broadcasts the Gateway published from here, or -1
   */
  readonly published: number

  /**
   * Game Server sessions handed to other shards so far
   */
  readonly moved: number

  /**
   * Game Server sessions taken over from other shards so far
   */
  readonly adopted: number

  /**
   * Master sessions taken over from other shards so far
   */
  readonly lobbied: number
}

const key = Bun.env['TLS_KEY']
const cert = Bun.env['TLS_CERT']
const tls = key === undefined || cert === undefined ? null : { key, cert }

/**
 * Ports of one role, ten apart so every shard has room for its own
 * @param first port of the role's TCP and UDP listeners
 */
const row = (first: number): TransportPorts => ({
  udp: first,
  tcp: first,
  webSocket: first + 10,
  secureWebSocket: tls === null ? null : first + 60,
})

const port = Number(Bun.env['PORT'])
const peers: number[] =
  Bun.env['PEERS'] === undefined
    ? []
    : (JSON.parse(Bun.env['PEERS']) as number[])
const link =
  peers.length === 0
    ? await ShardLink.open()
    : await ShardLink.open({
        /**
         * The machine's first shard, then one per worker
         */
        id: Number(Bun.env['SHARD']) + (Cluster.workerId ?? 0),
        /**
         * Where every machine listens for the others
         */
        peers: peers.map<ShardPeer>((peer: number): ShardPeer => ({
          hostname: '127.0.0.1',
          port: peer,
        })),
        /**
         * Keeps strangers off the link
         */
        secret: Bun.env['SECRET'] ?? '',
      })
const gateway = Bun.env['GATEWAY'] === '1' ? new Gateway(link) : null
const pool =
  Bun.env['POOL'] === '1'
    ? new WorkerPool<PooledAttempt, string>({
        /**
         * Checks passwords slowly
         */
        script: `${import.meta.dir}/../doorman/index.ts`,
        /**
         * One thread is plenty
         */
        workers: 1,
      })
    : null
const owner = Bun.env['OWNER'] === undefined ? null : Number(Bun.env['OWNER'])
const roles =
  Bun.env['ROLES'] === undefined
    ? null
    : (Bun.env['ROLES'].split(',') as RoleName[])
const service = Bun.env['HOOKS'] ?? null
const quiet =
  Bun.env['INACTIVITY'] === undefined ? null : Number(Bun.env['INACTIVITY'])
const hooks: WebHookSettings | null =
  service === null
    ? null
    : {
        baseUrl: `${service}?shard=${String(link.id)}`,
        pathCreate: 'create',
        pathClose: 'close',
        pathJoin: 'join',
        pathLeave: 'leave',
        pathLoad: 'load',
        pathEvent: 'event',
        pathGameProperties: 'properties',
        isPersistent: true,
      }

const config: PhotonConfig = {
  token: { tokenKey: 'token key', hmacKey: 'hmac key' },
  bind: '127.0.0.1',
  ...(tls === null ? {} : { tls }),
  name: { ports: row(port) },
  master: {
    ports: row(port + 20),
    gameChangesPublishInterval: 20,
    contextTtl: Number(Bun.env['TTL'] ?? 5000),
    requireSecureConnection: Bun.env['SECURE'] === '1',
    allowAsyncJoin: hooks !== null,
  },
  games: [
    {
      ports: row(port + 40),
      ...(hooks === null ? {} : { hooks }),
      ...(quiet === null ? {} : { inactivityTimeout: quiet }),
    },
  ],
  udp: { ackDelay: 0, sendDelay: 0, resendTimeout: 20 },
  ...(roles === null ? {} : { roles }),
  ...(pool === null
    ? {}
    : {
        authentication: {
          enabled: true,
          allowAnonymous: true,
          providers: {
            [CustomAuthenticationType.CUSTOM]: new PooledProvider(pool),
          },
        },
      }),
  scaling: {
    link,
    layout: Bun.env['LAYOUT'] === 'apart' ? 'apart' : 'shared',
    gateway,
    ...(owner === null ? {} : { applications: (): number => owner }),
  },
}

const server = await PhotonServer.of(config).bind()
const probe = Bun.serve({
  /**
   * Loopback only
   */
  hostname: '127.0.0.1',
  /**
   * A port per shard
   */
  port: Number(Bun.env['PROBE']) + link.id,
  /**
   * Answers with what this shard knows about itself
   */
  fetch: (): Response => {
    const report: Report = {
      shard: link.id,
      pid: process.pid,
      rooms: server.gameServers.flatMap<string>(
        (game: (typeof server.gameServers)[number]): string[] =>
          game.rooms
            .all()
            .map<string>(
              (room: ReturnType<typeof game.rooms.all>[number]): string =>
                room.name,
            ),
      ),
      published: gateway?.stats.published ?? -1,
      moved: server.grid?.stats.moved.game ?? 0,
      adopted: server.grid?.stats.adopted.game ?? 0,
      lobbied: server.grid?.stats.adopted.master ?? 0,
    }

    return Response.json(report)
  },
})

/**
 * Lets clients finish, then closes everything this shard opened
 */
const stop = async (): Promise<void> => {
  await probe.stop(true)
  await server.shutdown(2000)
  gateway?.close()
  await pool?.close()
  await link.close()
}

if (Bun.isMainThread) Cluster.onStop(stop)
else WorkerGroup.onStop(stop)

Cluster.ready()
