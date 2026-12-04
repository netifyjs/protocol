import {
  AttributeKey,
  type Channel,
  type ChannelHandler,
  type ChannelSetup,
  type Gateway,
  type ShardLink,
  type ShardMap,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import type { Session } from '../../../dispatch/session/index.ts'
import { Layout } from '../../../scale/layout/index.ts'
import { Mesh } from '../../../scale/mesh/index.ts'
import type { PlacementRule } from '../../../scale/placement/index.ts'
import type { Portable, Reach } from '../../../scale/portable/index.ts'
import { Tunnel } from '../../../scale/tunnel/index.ts'
import { Sequence } from '../../pro/sequence/index.ts'
import { BlueBox } from '../bluebox/gateway/index.ts'
import { PacketCipher } from '../cipher/index.ts'
import { SmartFox2XCodec } from '../codec/index.ts'
import type { ZoneConfig, ZonesConfig } from '../config/index.ts'
import { FloodGate } from '../flood/gate/index.ts'
import { FloodFilter } from '../flood/index.ts'
import { BuddyHandler } from '../handler/buddy/index.ts'
import { ChatHandler } from '../handler/chat/index.ts'
import { ExtensionHandler } from '../handler/extension/index.ts'
import { GameHandler } from '../handler/game/index.ts'
import { RoomHandler } from '../handler/room/index.ts'
import { SessionHandler } from '../handler/session/index.ts'
import type { Member } from '../member/index.ts'
import { ClientDisconnectionEvent } from '../packet/event/disconnection/index.ts'
import type { HandshakeRequest } from '../packet/handshake/request/index.ts'
import type { LoginRequest } from '../packet/login/request/index.ts'
import { SmartFox2X } from '../protocol/index.ts'
import type { SessionLookup } from '../sessions/index.ts'
import { WebSocketBridge } from '../websocket/index.ts'
import { Zone } from '../zone/index.ts'

/**
 * How a set of zones is set up
 */
export type ZonesOptions = {
  /**
   * Oldest client API version let in, any by default
   */
  readonly minApiVersion?: string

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

  /**
   * Milliseconds a lookup waits for each other shard, 1000 by default
   */
  readonly lookupTimeout?: number
}

/**
 * What a session knows before it logs in
 */
export type SessionSeed = {
  /**
   * Token the handshake gave it, or null
   */
  readonly token: string | null

  /**
   * Its encryption key as the client got it, or null
   */
  readonly secret: string | null
}

/**
 * A logged in user together with their zone
 */
export type Caller = {
  /**
   * Who sent the request
   */
  readonly member: Member

  /**
   * The zone they're in
   */
  readonly zone: Zone
}

/**
 * The zones one server runs, and every session connected to it
 * @class
 */
export class Zones implements SessionLookup, Portable<SessionSeed> {
  /**
   * Goes in front of the link topics the zones use by default
   */
  public static readonly topic: string = 'netify:protocol:smartfox2x'

  /**
   * Where each connection keeps its session token
   */
  private static readonly token: AttributeKey<string> =
    new AttributeKey<string>('netify:protocol:smartfox2x:token')

  /**
   * What the zones speak
   */
  public readonly protocol: SmartFox2X

  /**
   * Oldest client API version let in, or null
   */
  public readonly minApiVersion: string | null

  /**
   * Zones by name
   */
  private readonly zones: Map<string, Zone>

  /**
   * Connections that shook hands, by session token
   */
  private readonly tokens: Map<string, Channel>

  /**
   * Looks for users who went quiet
   */
  private readonly sweeper: Timer

  /**
   * Keeps one state across the server's shards, or null
   */
  private readonly mesh: Mesh<SessionSeed> | null

  /**
   * Writes requests the way a client does
   */
  private readonly client: SmartFox2X

  /**
   * Milliseconds a lookup waits for each other shard
   */
  private readonly lookupTimeout: number

  /**
   * @param protocol what the zones speak
   * @param config every zone by name
   * @param options how the set is set up
   */
  private constructor(
    protocol: SmartFox2X,
    config: ZonesConfig,
    options: ZonesOptions,
  ) {
    this.protocol = protocol
    this.minApiVersion = options.minApiVersion ?? null
    this.lookupTimeout = options.lookupTimeout ?? 1000
    this.zones = new Map<string, Zone>()
    this.tokens = new Map<string, Channel>()

    this.client = SmartFox2X.client({
      /**
       * Compresses the way the server does
       */
      compressionThreshold: protocol.compressionThreshold,
    })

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
             * Tokens and keys travel with their session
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
    this.mesh?.courier
      .answer('frozen', (token: unknown): Promise<true | null> =>
        this.lost(String(token)),
      )
      .answer('secure', (token: unknown): string | null =>
        this.protect(String(token)),
      )

    const userIds = new Sequence(link?.id ?? 0, link?.count ?? 1)
    const roomIds = new Sequence(link?.id ?? 0, link?.count ?? 1)
    const fanout = this.mesh?.fanout ?? null
    for (const [name, zone] of Object.entries<ZoneConfig>(config)) {
      this.zones.set(
        name,
        Zone.of(name, zone, userIds, roomIds, fanout, protocol),
      )
    }

    const shared = [...this.zones.values()].some(
      (zone: Zone): boolean => zone.shared !== null,
    )
    if (shared) protocol.gate = new FloodGate(this)

    this.sweeper = setInterval((): void => {
      this.sweep()
    }, 1000)
    this.sweeper.unref()
  }

  /**
   * Builds every zone in a config
   * @param protocol what the zones speak
   * @param config every zone by name
   * @param options how the set is set up
   */
  public static of(
    protocol: SmartFox2X,
    config: ZonesConfig,
    options: ZonesOptions = {},
  ): Zones {
    const timeout = options.lookupTimeout ?? 1000
    if (!(timeout > 0)) throw new RangeError('Lookup timeout is invalid')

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
   * The zone a user is logged into
   * @param member a logged in user
   */
  public zoneOf(member: Member): Zone {
    return this.get(member.zone)
  }

  /**
   * Who's behind a request and whether they may make it, or null
   * @param session the connection
   * @param request name of the request
   */
  public admit(session: Session<Member>, request: string): Caller | null {
    const member = session.user
    if (member === null) return null

    const zone = this.zoneOf(member)
    return zone.permits(member, request) ? { member, zone } : null
  }

  /**
   * Gives a connection a session token
   * @param channel the connection
   */
  public issue(channel: Channel): string {
    const known = channel.attributes.get<string>(Zones.token)
    if (known !== null) this.tokens.delete(known)

    const token = crypto.randomUUID().replaceAll('-', '')
    channel.attributes.set<string>(Zones.token, token)
    this.tokens.set(token, channel)

    return token
  }

  /**
   * The token a connection was given, or null
   * @param channel the connection
   */
  public tokenOf(channel: Channel): string | null {
    return channel.attributes.get<string>(Zones.token)
  }

  /**
   * Forgets a connection's token
   * @param channel the connection that closed
   */
  public revoke(channel: Channel): void {
    const token = channel.attributes.get<string>(Zones.token)
    if (token !== null && this.tokens.get(token) === channel) {
      this.tokens.delete(token)
    }
  }

  /**
   * Takes back a user who reconnected in time, or null
   * @param token token of the session they lost
   */
  public thaw(token: string): Member | null {
    for (const zone of this.zones.values()) {
      const member = zone.thaw(token)
      if (member !== null) return member
    }

    return null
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
    if (!this.mesh.move(channel, packet.zone, bytes)) return false

    this.revoke(channel)
    return true
  }

  /**
   * Hands a returning user to the shard that kept their session, false if none did
   * @param channel the connection they came back on
   * @param token token of the session they lost
   * @param packet the handshake they sent
   */
  public async recover(
    channel: Channel,
    token: string,
    packet: HandshakeRequest,
  ): Promise<boolean> {
    const mesh = this.mesh
    const bytes = this.client.encode(packet)
    if (mesh === null || bytes === null) return false

    const found = await mesh.courier.seek<true>(
      'frozen',
      token,
      this.lookupTimeout,
    )
    if (found === null || !channel.isActive) return false

    mesh.tunnel.move(channel, found.shard, bytes)
    return true
  }

  /**
   * Switches a session's encryption on and gives its key, or null
   * @param token what the handshake response carried
   */
  public async secure(token: string): Promise<string | null> {
    const secret = this.protect(token)
    if (secret !== null || this.mesh === null) return secret

    const found = await this.mesh.courier.seek<string>(
      'secure',
      token,
      this.lookupTimeout,
    )
    return found === null ? null : found.value
  }

  /**
   * A session's token and key as they travel to another shard
   * @param channel the connection that's moving
   */
  public carry(channel: Channel): SessionSeed {
    return {
      token: this.tokenOf(channel),
      secret: SmartFox2XCodec.cipherOf(channel)?.secret() ?? null,
    }
  }

  /**
   * Gives a moved session its token and key
   * @param channel the connection on this shard
   * @param seed what it knew before it moved
   */
  public adopt(channel: Channel, seed: SessionSeed): void {
    if (seed.token !== null) {
      channel.attributes.set<string>(Zones.token, seed.token)
      this.tokens.set(seed.token, channel)
    }

    if (seed.secret !== null) {
      SmartFox2XCodec.secure(channel, PacketCipher.parse(seed.secret))
    }
  }

  /**
   * Whether a handler stops once its session moved
   * @param handler one of the connection's handlers
   */
  public retires(handler: ChannelHandler): boolean {
    return (
      handler instanceof SmartFox2XCodec ||
      handler instanceof FloodGate ||
      handler instanceof PacketDispatcher
    )
  }

  /**
   * Whether a session's transport lets a lost user come back
   * @param channel the connection
   */
  public resumable(channel: Channel): boolean {
    return (
      !BlueBox.carries(channel) &&
      channel.pipeline.find<WebSocketBridge>(WebSocketBridge) === null
    )
  }

  /**
   * How a session takes a broadcast
   * @param channel the connection
   */
  public reach(channel: Channel): Reach {
    if (SmartFox2XCodec.cipherOf(channel) !== null) return 'packet'

    return Zone.direct(channel) ? 'socket' : 'pipeline'
  }

  /**
   * A packet as one frame every plain session can share, or null
   * @param packet what's being broadcast
   */
  public encode(packet: unknown): Uint8Array | null {
    return this.protocol.encode(packet)
  }

  /**
   * The connection a logged in user is on, or null
   * @param id their user id
   */
  public byUser(id: number): Channel | null {
    for (const zone of this.zones.values()) {
      const member = zone.find(id)
      if (member !== null) return member.channel
    }

    return null
  }

  /**
   * Adds the handlers for every system request to a dispatcher
   * @param dispatcher where the game's own handlers go too
   */
  public serve(dispatcher: PacketDispatcher<Member>): PacketDispatcher<Member> {
    const counted = [...this.zones.values()].some(
      (zone: Zone): boolean =>
        (zone.flood?.limit(FloodFilter.unknown) ?? null) !== null,
    )
    if (counted) {
      dispatcher.add<ExtensionHandler>(new ExtensionHandler(this))
    }

    return dispatcher
      .add<SessionHandler>(new SessionHandler(this))
      .add<RoomHandler>(new RoomHandler(this))
      .add<ChatHandler>(new ChatHandler(this))
      .add<BuddyHandler>(new BuddyHandler(this))
      .add<GameHandler>(new GameHandler(this))
  }

  /**
   * Stops looking for quiet users and lets go of sessions shared with other shards
   */
  public async shutdown(): Promise<void> {
    clearInterval(this.sweeper)

    await this.mesh?.shutdown()
  }

  /**
   * Whether a lost user with this token may still come back to this shard
   * @param token token of the session they lost
   */
  private holds(token: string): boolean {
    for (const zone of this.zones.values()) {
      if (zone.holds(token)) return true
    }

    return false
  }

  /**
   * Whether a user with this token lost their client and may come back here
   * @param token token of the session they lost
   */
  private async lost(token: string): Promise<true | null> {
    const channel = this.tokens.get(token)
    if (channel !== undefined && Tunnel.carries(channel)) {
      await this.mesh?.tunnel.vanished(channel)
    }

    return this.holds(token) ? true : null
  }

  /**
   * Switches encryption on for a session on this shard and gives its key, or null
   * @param token what the handshake response carried
   */
  private protect(token: string): string | null {
    const channel = this.tokens.get(token)
    if (channel === undefined) return null

    const cipher = SmartFox2XCodec.cipherOf(channel) ?? PacketCipher.generate()
    SmartFox2XCodec.secure(channel, cipher)
    this.mesh?.fanout.separate(channel)

    return cipher.secret()
  }

  /**
   * Cuts off users who sent nothing for too long
   * @param now clock time in ms
   */
  private sweep(now: number = Date.now()): void {
    for (const zone of this.zones.values()) {
      if (zone.maxUserIdle <= 0) continue

      for (const member of [...zone.members.values()]) {
        const channel = member.channel
        if (channel === null) continue

        if (channel.bytesRead !== member.heard) {
          member.heard = channel.bytesRead
          member.heardAt = now
          continue
        }

        if (now - member.heardAt >= zone.maxUserIdle * 1000) {
          zone.disconnect(member, ClientDisconnectionEvent.idle())
        }
      }
    }
  }
}
