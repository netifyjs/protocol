import type { Channel, ChannelHandler } from '@netifyjs/netify'

import { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import type { Portable, Reach } from '../../../scale/portable/index.ts'
import { Tunnel } from '../../../scale/tunnel/index.ts'
import { BalancingCodec } from '../../balancing/codec/index.ts'
import { GameGate } from '../../game/gate/index.ts'
import { SharedFrames } from '../../game/shared/index.ts'
import { TouchHandler } from '../../game/touch/index.ts'
import { OperationGate } from '../../master/gate/index.ts'
import { FrontBridge } from '../front/index.ts'
import { GameRouter } from '../route/game/index.ts'
import { MasterRouter } from '../route/master/index.ts'
import type { GameSeat } from '../seat/game/index.ts'
import type { MasterSeat } from '../seat/master/index.ts'
import { type SeedRole, Seeds, type SessionSeed } from '../seed/index.ts'
import { SpreadHandler } from '../spread/index.ts'

/**
 * Photon's side of moving sessions and sharing broadcasts between shards
 * @class
 */
export class Sessions implements Portable<SessionSeed> {
  /**
   * Encodes a room event once for the sessions that share it
   */
  private readonly frames: SharedFrames

  /**
   * The Master of this shard, or null
   */
  private mastering: MasterSeat | null

  /**
   * The Game Server of this shard, or null
   */
  private playing: GameSeat | null

  /**
   * Sessions of each server taken over from other shards so far
   */
  private readonly counts: Record<SeedRole, number>

  /**
   * Starts with no server to move sessions to
   */
  public constructor() {
    this.counts = { master: 0, game: 0 }
    this.frames = new SharedFrames()
    this.mastering = null
    this.playing = null
  }

  /**
   * Sessions of each server taken over from other shards so far
   */
  public get adopted(): Readonly<Record<SeedRole, number>> {
    return { ...this.counts }
  }

  /**
   * Lets moved sessions reach this shard's Master
   * @param seat the Master's place in the cluster
   */
  public master(seat: MasterSeat): void {
    this.mastering = seat
  }

  /**
   * Lets moved sessions reach this shard's Game Server
   * @param seat the Game Server's place in the cluster
   */
  public game(seat: GameSeat): void {
    this.playing = seat
  }

  /**
   * What a session knew before it moved
   * @param channel the connection that's moving
   */
  public carry(channel: Channel): SessionSeed {
    return Seeds.stashed(channel)
  }

  /**
   * Builds the pipeline of a session moved here
   * @param channel the connection on its new shard
   * @param state what the session knew
   */
  public adopt(channel: Channel, state: SessionSeed): void {
    const seat = state.role === 'master' ? this.mastering : this.playing
    if (seat === null) throw new Error('Server is missing')

    seat.adopt(channel, state)
    this.counts[state.role] += 1
  }

  /**
   * Whether a handler stops once the session moved
   * @param handler one of the connection's handlers
   */
  public retires(handler: ChannelHandler): boolean {
    return (
      handler instanceof PacketDispatcher ||
      handler instanceof BalancingCodec ||
      handler instanceof GameGate ||
      handler instanceof OperationGate ||
      handler instanceof TouchHandler ||
      handler instanceof MasterRouter ||
      handler instanceof GameRouter ||
      handler instanceof SpreadHandler
    )
  }

  /**
   * How a session takes a broadcast
   * @param channel the connection
   */
  public reach(channel: Channel): Reach {
    if (SharedFrames.reads(channel)) return 'socket'

    const away =
      Tunnel.carries(channel) ||
      channel.pipeline.get<FrontBridge>(FrontBridge.NAME)?.engaged === true

    return away ? 'pipeline' : 'packet'
  }

  /**
   * A room event as bytes every session can share, or null
   * @param packet what's being broadcast
   */
  public encode(packet: unknown): Uint8Array | null {
    return this.frames.frame(packet)
  }
}
