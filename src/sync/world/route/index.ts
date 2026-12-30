import { EncoderError, type ReliablePeer } from '@netifyjs/netify'

import { State } from '../../../control/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { TextProtocol } from '../../../format/text/protocol/index.ts'
import type { Session } from '../../../session/client/index.ts'
import { FrameStamp } from '../../stamp/index.ts'
import { LaneModes } from '../../../session/resume/lanes/index.ts'

/**
 * How frames get to one viewer
 * @class
 */
export class SyncRoute {
  /**
   * Most bytes of changes in one frame
   */
  private static readonly largest: number = 16 * 1024

  /**
   * Bytes kept free for compression headers
   */
  private static readonly spare: number = 16

  /**
   * Messages an ordered lane may have waiting
   */
  private static readonly maxQueued: number = 64

  /**
   * Who gets the frames
   */
  private readonly session: Session

  /**
   * Protocol that packs them
   */
  private readonly protocol: Protocol

  /**
   * Bytes around a frame's changes
   */
  private readonly overhead: number

  /**
   * Bytes of changes per byte on the wire
   */
  private readonly density: number

  /**
   * Peer the lanes were looked up for, or null
   */
  private peer: ReliablePeer | null

  /**
   * Lane that may drop frames, or null
   */
  private loose: number | null

  /**
   * Lane for frames that don't fit a packet
   */
  private ordered: number

  /**
   * Most bytes of changes in a frame
   */
  private room: number

  /**
   * @param session who gets the frames
   * @param protocol protocol that packs them
   */
  public constructor(session: Session, protocol: Protocol) {
    this.session = session
    this.protocol = protocol
    this.overhead = SyncRoute.measure(protocol) + SyncRoute.spare
    this.density = protocol instanceof TextProtocol ? 3 / 4 : 1
    this.peer = null
    this.loose = null
    this.ordered = 0
    this.room = this.within(Math.min(SyncRoute.largest, protocol.largestFrame))
  }

  /**
   * Most bytes of changes in a frame
   */
  public get limit(): number {
    return this.room
  }

  /**
   * Whether frames can get lost on the way
   */
  public get isLoose(): boolean {
    return this.loose !== null
  }

  /**
   * Whether a frame can go out without a copy
   */
  public get isDirect(): boolean {
    const { peer, internals } = this.session
    return (
      this.protocol.watchers === null &&
      internals.carrier === null &&
      (peer !== null || internals.directOutbound !== null)
    )
  }

  /**
   * How long a frame may take to be confirmed in ms
   */
  public get patience(): number {
    const round = this.peer?.rtt ?? 0
    return (round > 0 ? round * 1.5 : 150) + 50
  }

  /**
   * Whether the player can take another frame
   */
  public get isReady(): boolean {
    const { session } = this
    if (session.dropped || session.moving) return false

    const { peer } = session
    if (peer === null) return session.channel.isWritable
    if (peer.closing || peer.state !== 'connected') return false
    if (peer !== this.peer) this.follow(peer)

    return this.loose !== null || peer.snapshot().queued < SyncRoute.maxQueued
  }

  /**
   * Sends a frame
   * @param state the frame
   * @param whole whether it has to arrive in one packet
   */
  public send(state: State, whole: boolean): void {
    const { session } = this
    const { peer } = session
    if (peer === null) {
      session.send(state)
      return
    }

    if (peer !== this.peer) this.follow(peer)
    if (this.protocol.watchers !== null) session.internals.show(state, null)
    if (whole && this.loose !== null) {
      peer.send(this.loose, this.encode(state))
      return
    }

    const { carrier } = session.internals
    if (carrier === null) peer.send(this.ordered, this.encode(state))
    else carrier.deliverTo(this.ordered, state)
  }

  /**
   * Looks up the lanes of a new peer
   * @param peer the peer
   */
  private follow(peer: ReliablePeer): void {
    this.peer = peer
    this.loose = LaneModes.loose(peer)
    this.ordered = LaneModes.control(peer, 0)
    if (this.loose !== null) this.room = this.within(peer.payloadSize)
  }

  /**
   * Bytes of changes that fit a packet
   * @param size most bytes in the packet
   */
  private within(size: number): number {
    return Math.max(64, Math.floor((size - this.overhead) * this.density))
  }

  /**
   * Packs a frame
   * @param state the frame
   */
  private encode(state: State): Uint8Array {
    const bytes = this.protocol.encode(state)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return bytes
  }

  /**
   * Bytes an empty frame takes at most
   * @param protocol protocol that packs it
   */
  private static measure(protocol: Protocol): number {
    const empty = protocol.encode(
      State.of({ body: new Uint8Array(FrameStamp.most) }),
    )

    return empty?.length ?? 0
  }
}
