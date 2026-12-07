import {
  ConsoleLogger,
  type Channel,
  type ChannelSetup,
  type Gateway,
  type Logger,
  ShardSlots,
  type ShardLink,
  type ShardMap,
  type ShardSlotsOptions,
} from '@netifyjs/netify'

import { ScopeCarrier } from '../carrier/index.ts'

import { Courier } from '../courier/index.ts'
import { Fanout } from '../fanout/index.ts'
import { Placement, type PlacementRule } from '../placement/index.ts'
import type { ScopeKeeper } from '../keeper/index.ts'
import type { Portable } from '../portable/index.ts'
import { Tunnel } from '../tunnel/index.ts'

/**
 * What a protocol hands over to run on several shards
 */
export type MeshOptions<S> = {
  /**
   * Connects the shards
   */
  readonly link: ShardLink

  /**
   * Goes in front of every link topic the protocol uses
   */
  readonly topic: string

  /**
   * The protocol's side of a move and a broadcast
   */
  readonly portable: Portable<S>

  /**
   * Builds the pipeline of sessions moved here
   */
  readonly setup?: ChannelSetup | null

  /**
   * Picks a fixed shard for each scope, a hash of its name by default
   */
  readonly placement?: ShardMap | PlacementRule | null

  /**
   * Packs and rebuilds scopes so they can move between shards
   */
  readonly keeper?: ScopeKeeper | null

  /**
   * How scopes balance and move, with a keeper
   */
  readonly slots?: MeshSlots

  /**
   * Publishes shared broadcasts to every shard
   */
  readonly gateway?: Gateway | null

  /**
   * Hears about sessions and messages that failed
   */
  readonly logger?: Logger
}

/**
 * Tuning for scopes that move
 */
export type MeshSlots = Omit<
  ShardSlotsOptions,
  'link' | 'name' | 'mover' | 'logger'
>

/**
 * Everything a protocol needs to keep one state across shards
 * @class
 */
export class Mesh<S = unknown> {
  /**
   * Milliseconds a login waits for its scope to finish moving
   */
  private static readonly patience: number = 5000

  /**
   * Milliseconds between looks at a moving scope
   */
  private static readonly retryEvery: number = 50

  /**
   * Connects the shards
   */
  public readonly link: ShardLink

  /**
   * Decides which shard owns each scope
   */
  public readonly placement: Placement

  /**
   * Sends messages and questions under the protocol's prefix
   */
  public readonly courier: Courier

  /**
   * Moves sessions to the shard that owns their state
   */
  public readonly tunnel: Tunnel<S>

  /**
   * Sends broadcasts to sessions wherever their clients are
   */
  public readonly fanout: Fanout<S>

  /**
   * @param options what the protocol handed over
   */
  private constructor(options: MeshOptions<S>) {
    const logger = options.logger ?? new ConsoleLogger()
    const portable = options.portable

    this.link = options.link
    this.courier = Courier.of(options.link, options.topic, logger)
    this.tunnel = Tunnel.of<S>({
      /**
       * Shares the protocol's prefix
       */
      courier: this.courier,
      /**
       * The protocol's side of a move
       */
      portable,
      /**
       * Builds the pipeline of sessions moved here
       */
      setup: options.setup ?? null,
      /**
       * Hears about sessions that failed to start
       */
      logger,
      /**
       * Sessions move only with a keeper
       */
      moving: (options.keeper ?? null) !== null,
    })
    this.fanout = Fanout.of<S>({
      /**
       * Shares the protocol's prefix
       */
      courier: this.courier,
      /**
       * Knows which sessions have their client elsewhere
       */
      tunnel: this.tunnel,
      /**
       * The protocol's side of a broadcast
       */
      portable,
      /**
       * Publishes shared broadcasts, or null
       */
      gateway: options.gateway ?? null,
    })
    this.placement = Mesh.placed(options, this.tunnel, logger)
  }

  /**
   * Fixed placement, or slots that move with a keeper
   * @param options what the protocol handed over
   * @param tunnel carries sessions along with their scope
   * @param logger hears about moves that failed
   */
  private static placed<S>(
    options: MeshOptions<S>,
    tunnel: Tunnel<S>,
    logger: Logger,
  ): Placement {
    const keeper = options.keeper ?? null
    if (keeper === null) {
      return Placement.of(options.link, options.placement ?? null)
    }

    const slots = ShardSlots.of({
      ...options.slots,
      /**
       * Connects the shards
       */
      link: options.link,
      /**
       * Keeps these slots apart from other protocols
       */
      name: options.topic,
      /**
       * Packs and rebuilds the scopes
       */
      mover: new ScopeCarrier<S>(keeper, tunnel),
      /**
       * Hears about moves that failed
       */
      logger,
    })
    return Placement.moving(options.link, slots)
  }

  /**
   * A mesh over a link's shards
   * @param options what the protocol hands over
   */
  public static of<S>(options: MeshOptions<S>): Mesh<S> {
    const reason = Mesh.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    return new Mesh<S>(options)
  }

  /**
   * What's wrong with the options, or null
   * @param options what the caller passed in
   */
  private static refusal<S>(options: MeshOptions<S>): string | null {
    if (!options.link.isOpen) return 'Link is closed'
    if (options.topic === '') return 'Topic is empty'
    if (
      (options.link.isDynamic || options.link.count > 1) &&
      (options.setup ?? null) === null
    ) {
      return 'Setup is missing'
    }

    const keeper = options.keeper ?? null
    const placement = options.placement ?? null
    if (keeper !== null && placement !== null) {
      return 'Placement and keeper are both set'
    }

    if (options.slots !== undefined && placement !== null) {
      return 'Placement and slots are both set'
    }

    if (keeper !== null && (options.setup ?? null) === null) {
      return 'Setup is missing'
    }

    if (options.link.isDynamic && keeper === null && placement === null) {
      return 'Keeper is missing'
    }

    return null
  }

  /**
   * The shard a scope lives on, or null while it's moving
   * @param scope a zone, an application or a room
   */
  public ownerOf(scope: string): number | null {
    return this.placement.ownerOf(scope)
  }

  /**
   * The shard a scope lives on, waiting out a move, or null if it took too long
   * @param scope a zone, an application or a room
   */
  public async settled(scope: string): Promise<number | null> {
    const deadline = performance.now() + Mesh.patience
    let owner = this.placement.ownerOf(scope)
    while (owner === null && performance.now() < deadline) {
      await Bun.sleep(Mesh.retryEvery)
      owner = this.placement.ownerOf(scope)
    }

    return owner
  }

  /**
   * Whether a scope lives on this shard and isn't frozen for a move
   * @param scope a zone, an application or a room
   */
  public owns(scope: string): boolean {
    return this.placement.owns(scope)
  }

  /**
   * The shard a session's client is connected to
   * @param channel the session's connection on this shard
   */
  public frontOf(channel: Channel): number {
    return this.tunnel.hostOf(channel)?.front ?? this.link.id
  }

  /**
   * Hands a session to the shard that owns a scope, false if that's this one
   * @param channel the client's connection
   * @param scope what the session is entering
   * @param bytes the packet that asked for it, as the client would send it
   */
  public async move(
    channel: Channel,
    scope: string,
    bytes: Uint8Array,
  ): Promise<boolean> {
    const known = this.placement.ownerOf(scope)
    if (known === this.link.id) return false
    if (known !== null) {
      this.tunnel.move(channel, known, bytes)
      return true
    }

    channel.pauseReads()
    try {
      const owner = await this.settled(scope)
      if (!channel.isActive) return true
      if (owner === null) {
        void channel.close()
        return true
      }

      if (owner === this.link.id) return false

      this.tunnel.move(channel, owner, bytes)
      return true
    } finally {
      channel.resumeReads()
    }
  }

  /**
   * Sends every scope to other shards, waiting up to a timeout
   * @param timeout most milliseconds to wait, 30000 by default
   */
  public drain(timeout?: number): Promise<void> {
    return this.placement.drain(timeout)
  }

  /**
   * Ends every moved session and waits for handed off players to leave
   */
  public async shutdown(): Promise<void> {
    this.placement.close()
    this.tunnel.shutdown()
    this.fanout.shutdown()
    await this.link.drain()
    await new Promise<void>((resolve: () => void): void => {
      setImmediate(resolve)
    })

    this.courier.close()
  }
}
