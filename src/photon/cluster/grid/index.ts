import {
  type Channel,
  type Logger,
  type ShardLink,
  ShardMap,
} from '@netifyjs/netify'

import { Mesh } from '../../../scale/mesh/index.ts'
import type { PlacementRule } from '../../../scale/placement/index.ts'
import {
  TokenKeys,
  type TokenSettings,
} from '../../authentication/keys/index.ts'
import type { Clock } from '../../game/clock/index.ts'
import type { GameServer } from '../../game/server/index.ts'
import type { MasterServer } from '../../master/server/index.ts'
import {
  type MasterServerConfig,
  MasterSettings,
} from '../../master/settings/index.ts'
import type { NameServer } from '../../name/server/index.ts'
import type { MasterFeed } from '../../registry/index.ts'
import type { ScalingConfig } from '../../server/config/index.ts'
import type { Mountable } from '../../server/listeners/index.ts'
import { type PortShift, PortTable } from '../../server/ports/index.ts'
import {
  type AddressTable,
  Directory,
  type ShardAddresses,
} from '../directory/index.ts'
import { Dresser } from '../dresser/index.ts'
import { LinkFeed } from '../feed/index.ts'
import { FeedHub } from '../hub/index.ts'
import { SessionMover } from '../mover/index.ts'
import { MasterRouter } from '../route/master/index.ts'
import { NameRouter } from '../route/name/index.ts'
import { GameSeat } from '../seat/game/index.ts'
import { MasterSeat } from '../seat/master/index.ts'
import type { SeedRole, SessionSeed } from '../seed/index.ts'
import { Sessions } from '../sessions/index.ts'
import { Spreader } from '../spread/index.ts'

/**
 * What a deployment hands over to run on several shards
 */
export type GridOptions = {
  /**
   * Link, layout and placement
   */
  readonly scaling: ScalingConfig

  /**
   * Keys every shard shares
   */
  readonly token: TokenSettings

  /**
   * What the Master role is set up with
   */
  readonly master: MasterServerConfig

  /**
   * Runs the waits of moved sessions
   */
  readonly clock: Clock

  /**
   * Hears about sessions and messages that failed
   */
  readonly logger?: Logger
}

/**
 * How many sessions a shard passed on and took over
 */
export type GridStats = {
  /**
   * Sessions of each server handed to other shards so far
   */
  readonly moved: Readonly<Record<SeedRole, number>>

  /**
   * Sessions of each server taken over from other shards so far
   */
  readonly adopted: Readonly<Record<SeedRole, number>>
}

/**
 * One Photon deployment spread over the shards of a link
 * @class
 */
export class Grid {
  /**
   * Link topic prefix of a deployment that names none
   */
  public static readonly TOPIC: string = 'photon'

  /**
   * Game Server id of a deployment that names none
   */
  public static readonly GAME: string = 'game'

  /**
   * Places scopes, moves sessions and shares broadcasts
   */
  public readonly mesh: Mesh<SessionSeed>

  /**
   * What the deployment handed over
   */
  private readonly options: GridOptions

  /**
   * Whether every worker listens on the same stream ports
   */
  private readonly shared: boolean

  /**
   * Photon's side of a move and a broadcast
   */
  private readonly sessions: Sessions

  /**
   * Hands sessions to the shard that owns their scope
   */
  private readonly mover: SessionMover

  /**
   * Addresses every shard listens on
   */
  private readonly directory: Directory

  /**
   * Gathers room broadcasts
   */
  private readonly spreader: Spreader

  /**
   * Forgets a shard that went away
   */
  private readonly lost: (shard: number) => void

  /**
   * Merges what Game Server shards report, or null
   */
  private hub: FeedHub | null

  /**
   * Reports to the Masters of every shard, or null
   */
  private reporting: LinkFeed | null

  /**
   * @param options what the deployment handed over
   */
  private constructor(options: GridOptions) {
    const scaling = options.scaling
    const sessions = new Sessions()
    const mesh = Mesh.of<SessionSeed>({
      /**
       * Connects the shards
       */
      link: scaling.link,
      /**
       * Keeps Photon's messages apart from other protocols
       */
      topic: scaling.topic ?? Grid.TOPIC,
      /**
       * Photon's side of a move and a broadcast
       */
      portable: sessions,
      /**
       * Moved sessions get their pipeline as they're adopted
       */
      setup: (): void => undefined,
      /**
       * Applications and rooms each have their own rule
       */
      placement: Grid.placement(scaling),
      /**
       * Publishes room broadcasts, or null
       */
      gateway: scaling.gateway ?? null,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    })

    this.options = options
    this.mesh = mesh
    this.shared = (scaling.layout ?? 'shared') === 'shared'
    this.sessions = sessions
    this.mover = new SessionMover(mesh)
    this.directory = new Directory()
    this.spreader = new Spreader(mesh.fanout, options.clock)
    this.hub = null
    this.reporting = null
    this.lost = (shard: number): void => {
      this.directory.forget(shard)
    }

    mesh.courier
      .on('directory:here', (data: unknown, from: number): void => {
        this.met(from, data as ShardAddresses)
      })
      .watch(this.lost)
  }

  /**
   * A deployment over a link's shards
   * @param options what the deployment hands over
   */
  public static of(options: GridOptions): Grid {
    return new Grid(options)
  }

  /**
   * One rule for applications and rooms
   * @param scaling link, layout and placement
   */
  private static placement(scaling: ScalingConfig): PlacementRule {
    const hash = new ShardMap({
      /**
       * One slot per shard
       */
      count: scaling.link.count,
    })
    const chosen = scaling.applications
    const applications: PlacementRule =
      chosen === undefined
        ? (name: string): number => hash.shardOf(name)
        : chosen instanceof ShardMap
          ? (name: string): number => chosen.shardOf(name)
          : chosen
    const rooms: PlacementRule =
      scaling.rooms ?? ((name: string): number => hash.shardOf(name))

    return (scope: string): number =>
      scope.startsWith(NameRouter.SCOPE)
        ? applications(scope.slice(NameRouter.SCOPE.length))
        : rooms(scope.slice(MasterRouter.SCOPE.length))
  }

  /**
   * Connects the shards
   */
  public get link(): ShardLink {
    return this.mesh.link
  }

  /**
   * How many sessions this shard passed on and took over
   */
  public get stats(): GridStats {
    return { moved: this.mover.moved, adopted: this.sessions.adopted }
  }

  /**
   * How far this shard's ports sit from the configured ones
   */
  public get shift(): PortShift {
    const shift = this.mesh.link.id * PortTable.STRIDE

    return { udp: shift, stream: this.shared ? 0 : shift }
  }

  /**
   * Whether the stream listeners share their ports with other workers
   */
  public get reusePort(): boolean {
    return this.shared
  }

  /**
   * The shard an application's lobbies live on
   * @param application id of the game
   */
  public applicationOwner(application: string): number {
    return this.mesh.ownerOf(`${NameRouter.SCOPE}${application}`)
  }

  /**
   * The shard a room lives on behind shared ports
   * @param room name of the room
   */
  public roomOwner(room: string): number {
    return this.mesh.ownerOf(`${MasterRouter.SCOPE}${room}`)
  }

  /**
   * Keeps a session's broadcasts out of the Gateway
   * @param channel the session's connection
   */
  public separate(channel: Channel): void {
    this.spreader.separate(channel)
  }

  /**
   * The id this shard's Game Server reports under
   * @param id what the configuration names, or nothing
   */
  public gameId(id: string | undefined): string {
    const name = id ?? Grid.GAME

    return this.shared ? name : `${name}-${String(this.mesh.link.id)}`
  }

  /**
   * A Master whose clients move to the shard that owns their application
   * @param server the Master of this shard
   */
  public master(server: MasterServer): Mountable {
    const seat = new MasterSeat(
      server,
      this.mover,
      this.shared ? this.directory : null,
    )
    this.sessions.master(seat)

    return Dresser.mount(server, (channel: Channel): void => {
      seat.outfit(channel)
    })
  }

  /**
   * A Game Server whose rooms may live on any shard
   * @param server the Game Server of this shard
   */
  public game(server: GameServer): Mountable {
    const clock = this.options.clock
    const authority = TokenKeys.authority(
      this.options.token,
      TokenKeys.GAME,
      (): number => clock.now(),
    )
    if (authority === null) throw new Error('Token key is missing')

    const seat = new GameSeat(
      server,
      this.shared ? this.mover : null,
      this.spreader,
      authority,
      clock,
    )
    this.sessions.game(seat)
    this.reporting?.attach((): void => {
      server.replicate()
    })

    return Dresser.mount(server, (channel: Channel): void => {
      seat.outfit(channel)
    })
  }

  /**
   * A Name Server that knows the shard of every application
   * @param server the Name Server of this shard
   */
  public name(server: NameServer): Mountable {
    return Dresser.mount(server, (channel: Channel): void => {
      channel.pipeline.addBefore<NameRouter>(
        SessionMover.DISPATCHER,
        NameRouter.NAME,
        new NameRouter(this.mover, this.directory),
      )
    })
  }

  /**
   * What this shard's Game Server reports to
   * @param local the Master of this shard, or null
   */
  public feed(local: MasterFeed | null): MasterFeed {
    const courier = this.mesh.courier
    const settings = new MasterSettings(this.options.master)
    const hub =
      local === null ? null : new FeedHub(local, courier, settings.contextTtl)
    const feed = new LinkFeed(
      courier,
      (application: string): number => this.applicationOwner(application),
      hub,
    )

    this.hub = hub
    this.reporting = feed

    return feed
  }

  /**
   * Tells the other shards where this one listens
   * @param master addresses of this shard's Master, or null
   * @param game addresses of this shard's Game Server, or null
   */
  public start(master: AddressTable | null, game: AddressTable | null): void {
    const courier = this.mesh.courier
    const here: ShardAddresses = { master, game }
    this.directory.note(courier.shard, here)

    for (const shard of courier.others) {
      courier.tell(shard, 'directory:here', here)
    }

    this.hub?.greet()
  }

  /**
   * Ends every moved session and stops talking to the other shards
   */
  public async shutdown(): Promise<void> {
    this.mesh.courier.unwatch(this.lost)
    this.reporting?.shutdown()
    this.hub?.shutdown()
    this.reporting = null
    this.hub = null

    await this.mesh.shutdown()
  }

  /**
   * Notes where another shard listens and answers one that's new
   * @param shard who's telling
   * @param addresses where it listens
   */
  private met(shard: number, addresses: ShardAddresses): void {
    if (!this.directory.note(shard, addresses)) return

    const here = this.directory.of(this.mesh.courier.shard)
    if (here !== null) this.mesh.courier.tell(shard, 'directory:here', here)
  }
}
