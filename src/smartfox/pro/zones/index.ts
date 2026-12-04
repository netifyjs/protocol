import type {
  Channel,
  ChannelHandler,
  ChannelSetup,
  Gateway,
  ShardLink,
  ShardMap,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { Layout } from '../../../scale/layout/index.ts'
import { Mesh } from '../../../scale/mesh/index.ts'
import type { PlacementRule } from '../../../scale/placement/index.ts'
import type { Portable, Reach } from '../../../scale/portable/index.ts'
import { BlueBox } from '../bluebox/gateway/index.ts'
import { SmartFoxProCodec } from '../codec/index.ts'
import { BuddyHandler } from '../handler/buddy/index.ts'
import { ChatHandler } from '../handler/chat/index.ts'
import { SharedChatHandler } from '../handler/shared/index.ts'
import { LoginHandler } from '../handler/login/index.ts'
import { RoomHandler } from '../handler/room/index.ts'
import { SeatHandler } from '../handler/seat/index.ts'
import { VariableHandler } from '../handler/variable/index.ts'
import { defaultMessages } from '../messages/index.ts'
import type { ZoneOptions } from '../options/index.ts'
import type { LoginRequest } from '../packet/login/request/index.ts'
import { SmartFoxPro } from '../protocol/index.ts'
import { Sequence } from '../sequence/index.ts'
import type { User } from '../user/index.ts'
import { Zone } from '../zone/index.ts'

/**
 * Every zone of a server, by the name clients log into
 */
export type ZonesConfig = Readonly<Record<string, ZoneOptions>>

/**
 * How a set of zones is set up
 */
export type ZonesOptions = {
  /**
   * What a login to an unknown zone is told
   */
  readonly zoneMissing?: string

  /**
   * What a request with no login is told
   */
  readonly notLoggedIn?: string

  /**
   * Connects the server's shards, null to keep them apart
   */
  readonly link?: ShardLink | null

  /**
   * Picks the shard for a zone, a hash of its name by default
   */
  readonly placement?: ShardMap | PlacementRule

  /**
   * Builds the pipeline of sessions that moved here from another shard
   */
  readonly setup?: ChannelSetup

  /**
   * Publishes room broadcasts once for every shard
   */
  readonly gateway?: Gateway | null

  /**
   * Goes in front of the link topics the zones use
   */
  readonly topic?: string
}

/**
 * What a session knows before it logs in
 */
export type SessionSeed = {
  /**
   * The random key it was given, or null
   */
  readonly key: string | null
}

/**
 * The zones one server runs, picked by name at login
 * @class
 */
export class Zones implements Portable<SessionSeed> {
  /**
   * Goes in front of the link topics the zones use by default
   */
  public static readonly topic: string = 'netify:protocol:smartfox'

  /**
   * What a login to an unknown zone is told
   */
  public readonly zoneMissing: string

  /**
   * What a request with no login is told
   */
  public readonly notLoggedIn: string

  /**
   * Zones by name
   */
  private readonly zones: Map<string, Zone>

  /**
   * Turns packets into bytes for broadcasts
   */
  private readonly protocol: Protocol

  /**
   * Keeps one state across the server's shards, or null
   */
  private readonly mesh: Mesh<SessionSeed> | null

  /**
   * Writes requests the way a client does
   */
  private readonly client: SmartFoxPro

  /**
   * @param protocol turns packets into bytes for broadcasts
   * @param config every zone by name
   * @param options how the set is set up
   */
  private constructor(
    protocol: Protocol,
    config: ZonesConfig,
    options: ZonesOptions,
  ) {
    this.zoneMissing = options.zoneMissing ?? defaultMessages.zoneMissing
    this.notLoggedIn = options.notLoggedIn ?? defaultMessages.notLoggedIn
    this.zones = new Map<string, Zone>()

    this.protocol = protocol
    this.client = SmartFoxPro.client()

    Layout.check(options.link)
    const link = options.link ?? null
    this.mesh =
      link === null
        ? null
        : Mesh.of<SessionSeed>({
            /**
             * Connects the shards
             */
            link,
            /**
             * Keeps the zones' topics apart from others
             */
            topic: options.topic ?? Zones.topic,
            /**
             * Random keys travel with their session
             */
            portable: this,
            /**
             * Builds the pipeline of sessions that moved here
             */
            setup: options.setup ?? null,
            /**
             * Picks the shard for a zone
             */
            placement: options.placement ?? null,
            /**
             * Publishes room broadcasts once, or null
             */
            gateway: options.gateway ?? null,
          })

    const userIds = new Sequence(link?.id ?? 0, link?.count ?? 1)
    const roomIds = new Sequence(link?.id ?? 0, link?.count ?? 1)
    const fanout = this.mesh?.fanout ?? null
    for (const [name, zone] of Object.entries<ZoneOptions>(config)) {
      this.zones.set(
        name,
        Zone.of(name, protocol, zone, userIds, roomIds, fanout),
      )
    }
  }

  /**
   * Builds every zone in a config
   * @param protocol turns packets into bytes for broadcasts
   * @param config every zone by name
   * @param options how the set is set up
   */
  public static of(
    protocol: Protocol,
    config: ZonesConfig,
    options: ZonesOptions = {},
  ): Zones {
    return new Zones(protocol, config, options)
  }

  /**
   * A zone by name, or null
   * @param name what a client asked to log into
   */
  public find(name: string): Zone | null {
    return this.zones.get(name) ?? null
  }

  /**
   * A zone from the config
   * @param name one of the config's keys
   */
  public get(name: string): Zone {
    const zone = this.zones.get(name)
    if (zone === undefined) throw new Error('Zone is missing')

    return zone
  }

  /**
   * The shard a zone lives on
   * @param name a zone's name
   */
  public ownerOf(name: string): number {
    return this.mesh?.ownerOf(name) ?? 0
  }

  /**
   * Whether a zone lives on this shard
   * @param name a zone's name
   */
  public owns(name: string): boolean {
    return this.mesh?.owns(name) ?? true
  }

  /**
   * The shard a session's client is connected to
   * @param channel the session's connection on this shard
   */
  public frontOf(channel: Channel): number {
    return this.mesh?.frontOf(channel) ?? 0
  }

  /**
   * Hands a login to the shard its zone lives on, false if that's this one
   * @param channel the connection logging in
   * @param packet zone, name and password
   */
  public forward(channel: Channel, packet: LoginRequest): boolean {
    const bytes = this.client.encode(packet)
    if (this.mesh === null || bytes === null) return false

    return this.mesh.move(channel, packet.zone, bytes)
  }

  /**
   * A session's random key as it travels to another shard
   * @param channel the connection that's moving
   */
  public carry(channel: Channel): SessionSeed {
    return { key: LoginHandler.keyOf(channel) }
  }

  /**
   * Gives a moved session its random key
   * @param channel the connection on this shard
   * @param seed what it knew before it moved
   */
  public adopt(channel: Channel, seed: SessionSeed): void {
    if (seed.key !== null) LoginHandler.remember(channel, seed.key)
  }

  /**
   * Whether a handler stops once its session moved
   * @param handler one of the connection's handlers
   */
  public retires(handler: ChannelHandler): boolean {
    return (
      handler instanceof SmartFoxProCodec || handler instanceof PacketDispatcher
    )
  }

  /**
   * How a session takes a broadcast
   * @param channel the connection
   */
  public reach(channel: Channel): Reach {
    return BlueBox.carries(channel) ? 'pipeline' : 'socket'
  }

  /**
   * A packet as bytes every session can share, or null
   * @param packet what's being broadcast
   */
  public encode(packet: unknown): Uint8Array | null {
    return this.protocol.encode(packet)
  }

  /**
   * Lets go of sessions shared with other shards
   */
  public async shutdown(): Promise<void> {
    await this.mesh?.shutdown()
  }

  /**
   * Adds the handlers for every system request to a dispatcher
   * @param dispatcher where the game's own handlers go too
   */
  public serve(dispatcher: PacketDispatcher<User>): PacketDispatcher<User> {
    const shared = [...this.zones.values()].some(
      (zone: Zone): boolean => zone.flood?.shared === true,
    )

    return dispatcher
      .add<LoginHandler>(new LoginHandler(this))
      .add<RoomHandler>(new RoomHandler(this))
      .add<SeatHandler>(new SeatHandler())
      .add<ChatHandler>(shared ? new SharedChatHandler() : new ChatHandler())
      .add<VariableHandler>(new VariableHandler())
      .add<BuddyHandler>(new BuddyHandler())
  }
}
