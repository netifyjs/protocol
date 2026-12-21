import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { ReliableCodec } from '../../reliable/index.ts'
import type { GroupMembers } from '../members/index.ts'
import type { GroupPayload } from '../payload/index.ts'

/**
 * Relays to reliable UDP peers on the packet's lane
 * @class
 */
export class PeerSender<U = unknown> {
  /**
   * Finds the packet type of encoded bytes
   */
  private readonly protocol: Protocol

  /**
   * Who's in the group
   */
  private readonly members: GroupMembers<U>

  /**
   * @param protocol finds the packet type of encoded bytes
   * @param members who's in the group
   */
  public constructor(protocol: Protocol, members: GroupMembers<U>) {
    this.protocol = protocol
    this.members = members
  }

  /**
   * Sends to every peer and counts them
   * @param payload what everyone hears
   * @param except a member to leave out, or null
   */
  public send(payload: GroupPayload, except: Session<U> | null): number {
    return this.deliver(payload, except, null)
  }

  /**
   * Sends to the peers a predicate picks
   * @param payload what they hear
   * @param predicate chooses who receives it
   */
  public sendWhere(
    payload: GroupPayload,
    predicate: (session: Session<U>) => boolean,
  ): void {
    this.deliver(payload, null, predicate)
  }

  /**
   * Looks a lane up once per socket and relays to its peers
   * @param payload what they hear
   * @param except a member to leave out, or null
   * @param predicate chooses who receives it, or null
   */
  private deliver(
    payload: GroupPayload,
    except: Session<U> | null,
    predicate: ((session: Session<U>) => boolean) | null,
  ): number {
    let channel: unknown = null
    let codec: ReliableCodec | null = null
    let lane = 0
    let count = 0

    for (const session of this.members.peerSessions()) {
      if (session === except) continue
      if (predicate !== null && (!session.active || !predicate(session))) {
        continue
      }

      if (session.channel !== channel) {
        channel = session.channel
        codec = ReliableCodec.on(session.channel)
        lane = codec === null ? 0 : this.laneOf(codec, payload)
      }

      if (codec !== null && PeerSender.relay(session, lane, payload.bytes)) {
        count += 1
      }
    }

    return count
  }

  /**
   * Lane a payload travels on
   * @param codec codec on the peers' socket
   * @param payload what they hear
   */
  private laneOf(codec: ReliableCodec, payload: GroupPayload): number {
    if (payload.packet !== null) return codec.laneOf(payload.packet)
    if (!codec.hasLanes) return codec.defaultLane

    const type = this.protocol.packetType(payload.bytes)
    return type === null ? codec.defaultLane : codec.laneForType(type)
  }

  /**
   * Hands a peer the encoded packet, hanging up on one too far behind to take it
   * @param session a reliable UDP peer
   * @param lane which lane the packet goes out on
   * @param bytes the packet, encoded once for everyone
   */
  private static relay(
    session: Session,
    lane: number,
    bytes: Uint8Array,
  ): boolean {
    const peer = session.peer
    if (peer === null) return false

    try {
      peer.send(lane, bytes)
    } catch (error) {
      if (
        !(error instanceof RangeError) ||
        error.message !== 'Send queue is full'
      ) {
        throw error
      }

      void session.close()
      return false
    }

    return true
  }
}
