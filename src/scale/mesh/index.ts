import {
  ConsoleLogger,
  type Channel,
  type ChannelSetup,
  type Gateway,
  type Logger,
  type ShardLink,
  type ShardMap,
} from '@netifyjs/netify'

import { Courier } from '../courier/index.ts'
import { Fanout } from '../fanout/index.ts'
import { Placement, type PlacementRule } from '../placement/index.ts'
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
   * Picks the shard for a scope, a hash of its name by default
   */
  readonly placement?: ShardMap | PlacementRule | null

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
 * Everything a protocol needs to keep one state across shards
 * @class
 */
export class Mesh<S = unknown> {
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
    this.placement = Placement.of(options.link, options.placement ?? null)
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
    if (options.link.count > 1 && (options.setup ?? null) === null) {
      return 'Setup is missing'
    }

    return null
  }

  /**
   * The shard a scope lives on
   * @param scope a zone, an application or a room
   */
  public ownerOf(scope: string): number {
    return this.placement.ownerOf(scope)
  }

  /**
   * Whether a scope lives on this shard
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
  public move(channel: Channel, scope: string, bytes: Uint8Array): boolean {
    const owner = this.placement.ownerOf(scope)
    if (owner === this.link.id) return false

    this.tunnel.move(channel, owner, bytes)
    return true
  }

  /**
   * Ends every moved session and waits for handed off players to leave
   */
  public async shutdown(): Promise<void> {
    this.tunnel.shutdown()
    this.fanout.shutdown()
    await this.link.drain()
    await new Promise<void>((resolve: () => void): void => {
      setImmediate(resolve)
    })

    this.courier.close()
  }
}
