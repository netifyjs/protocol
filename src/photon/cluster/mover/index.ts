import type { Channel, HandlerContext } from '@netifyjs/netify'

import type { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import type { Mesh } from '../../../scale/mesh/index.ts'
import { Tunnel } from '../../../scale/tunnel/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { Carriage } from '../carriage/index.ts'
import { FrontBridge } from '../front/index.ts'
import { type SeedRole, Seeds, type SessionSeed } from '../seed/index.ts'

/**
 * What a session takes along on its way to another shard
 * @class
 */
export class Luggage {
  /**
   * Which server the session belongs to
   */
  public readonly role: SeedRole

  /**
   * A sealed token the new shard trusts, or null
   */
  public readonly ticket: string | null

  /**
   * Whether the new shard hears the init request again
   */
  public readonly introduce: boolean

  /**
   * Whether the new shard runs the last request again
   */
  public readonly request: boolean

  /**
   * @param role which server the session belongs to
   * @param ticket a sealed token the new shard trusts, or null
   * @param introduce whether the new shard hears the init request again
   * @param request whether the new shard runs the last request again
   */
  private constructor(
    role: SeedRole,
    ticket: string | null,
    introduce: boolean,
    request: boolean,
  ) {
    this.role = role
    this.ticket = ticket
    this.introduce = introduce
    this.request = request
  }

  /**
   * What a Master session takes along
   * @param request whether the new shard runs the last request again
   */
  public static master(request: boolean): Luggage {
    return new Luggage('master', null, true, request)
  }

  /**
   * What a Game Server session takes along
   * @param ticket a sealed token the new shard trusts
   */
  public static game(ticket: string): Luggage {
    return new Luggage('game', ticket, false, true)
  }
}

/**
 * Hands sessions to the shard that owns what they ask for
 * @class
 */
export class SessionMover {
  /**
   * Pipeline name every server gives its dispatcher
   */
  public static readonly DISPATCHER: string = 'photon:dispatcher'

  /**
   * Places scopes and carries the sessions
   */
  private readonly mesh: Mesh<SessionSeed>

  /**
   * Sessions of each server handed to other shards so far
   */
  private readonly counts: Record<SeedRole, number>

  /**
   * @param mesh places scopes and carries the sessions
   */
  public constructor(mesh: Mesh<SessionSeed>) {
    this.mesh = mesh
    this.counts = { master: 0, game: 0 }
  }

  /**
   * Sessions of each server handed to other shards so far
   */
  public get moved(): Readonly<Record<SeedRole, number>> {
    return { ...this.counts }
  }

  /**
   * The shard a scope lives on
   * @param scope an application or a room
   */
  public ownerOf(scope: string): number {
    return this.mesh.ownerOf(scope)
  }

  /**
   * Moves a session to the shard its scope lives on, false if it stays
   * @param context the connection
   * @param scope an application or a room
   * @param luggage what goes along
   */
  public async move(
    context: HandlerContext,
    scope: string,
    luggage: Luggage,
  ): Promise<boolean> {
    const channel = context.channel
    const owner = this.mesh.ownerOf(scope)
    if (owner === this.mesh.link.id || Tunnel.carries(channel)) return false

    const bridge = channel.pipeline.get<FrontBridge>(FrontBridge.NAME)
    const photon = PhotonPeer.of(channel)
    if (bridge === null || photon === null) return false

    const bytes = SessionMover.opening(bridge, luggage)
    Seeds.stash(channel, Seeds.of(luggage.role, photon, luggage.ticket))
    await SessionMover.release(channel)

    bridge.engage()
    photon.forward()
    this.counts[luggage.role] += 1
    this.mesh.tunnel.move(channel, owner, bytes)

    return true
  }

  /**
   * The first bytes the new shard reads
   * @param bridge remembers the last request
   * @param luggage what goes along
   */
  private static opening(bridge: FrontBridge, luggage: Luggage): Uint8Array {
    const latest = luggage.request ? bridge.latest : null
    const parts = [
      ...(luggage.introduce ? [Carriage.introduction()] : []),
      ...(latest === null ? [] : [Carriage.pack(latest)]),
    ]

    return Buffer.concat(parts)
  }

  /**
   * Tells this shard's server the session is gone
   * @param channel the client's connection
   */
  private static async release(channel: Channel): Promise<void> {
    const pipeline = channel.pipeline
    const name = SessionMover.DISPATCHER
    const dispatcher = pipeline.get<PacketDispatcher<unknown>>(name)
    const context = pipeline.context(name)
    if (dispatcher === null || context === null) return

    await dispatcher.channelInactive(context)
  }
}
