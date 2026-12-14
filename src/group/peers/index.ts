import { EncoderError } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { ReliableCodec } from '../../reliable/index.ts'
import type { GroupMembers } from '../members/index.ts'

/**
 * Relays encoded packets to reliable UDP peer members
 * @class
 */
export class PeerSender<U = unknown> {
  /**
   * Turns packets into bytes and inspects wire headers
   */
  private readonly protocol: Protocol

  /**
   * Group membership and cached peer lists
   */
  private readonly members: GroupMembers<U>

  /**
   * @param protocol turns packets into bytes
   * @param members group membership and cached peer lists
   */
  public constructor(protocol: Protocol, members: GroupMembers<U>) {
    this.protocol = protocol
    this.members = members
  }

  /**
   * Relays an encoded packet to reliable UDP peers
   * @param packet packet instance for lane lookup
   * @param bytes pre-encoded packet bytes
   * @param except a member to leave out, or null
   */
  public sendPacket(
    packet: object,
    bytes: Uint8Array,
    except: Session<U> | null,
  ): number {
    let lastChannel: unknown = null
    let lastCodec: ReliableCodec | null = null
    let lastLane = 0
    let count = 0

    for (const session of this.members.peerSessions()) {
      if (session === except) continue

      const channel = session.channel
      if (channel !== lastChannel) {
        lastChannel = channel
        lastCodec = ReliableCodec.on(channel)
        lastLane = lastCodec === null ? 0 : lastCodec.laneOf(packet)
      }

      if (lastCodec !== null && PeerSender.relay(session, lastLane, bytes)) {
        count += 1
      }
    }

    return count
  }

  /**
   * Resolves a lane from wire headers once and relays bytes to reliable UDP peers
   * @param bytes pre-encoded packet bytes
   * @param except a member to leave out, or null
   */
  public sendEncoded(bytes: Uint8Array, except: Session<U> | null): number {
    let inspected = false
    let type: unknown = null
    let lastChannel: unknown = null
    let lastCodec: ReliableCodec | null = null
    let lastLane = 0
    let count = 0

    for (const session of this.members.peerSessions()) {
      if (session === except) continue

      const channel = session.channel
      if (channel !== lastChannel) {
        lastChannel = channel
        lastCodec = ReliableCodec.on(channel)
        if (lastCodec !== null) {
          if (!lastCodec.hasLanes) {
            lastLane = lastCodec.defaultLane
          } else {
            if (!inspected) {
              inspected = true
              type = this.protocol.packetType(bytes)
            }

            lastLane =
              type === null
                ? lastCodec.defaultLane
                : lastCodec.laneForType(type)
          }
        } else {
          lastLane = 0
        }
      }

      if (lastCodec !== null && PeerSender.relay(session, lastLane, bytes)) {
        count += 1
      }
    }

    return count
  }

  /**
   * Lazily encodes and relays a packet to matching reliable UDP peers
   * @param packet what matching peers hear
   * @param bytes already encoded wire bytes, or null
   * @param predicate chooses which peers receive the packet
   */
  public sendWhere(
    packet: object,
    bytes: Uint8Array | null,
    predicate: (session: Session<U>) => boolean,
  ): void {
    let encoded = bytes
    let lastChannel: unknown = null
    let lastCodec: ReliableCodec | null = null
    let lastLane = 0

    for (const session of this.members.peerSessions()) {
      if (!session.active || !predicate(session)) continue

      encoded ??= this.encodePacket(packet)

      const channel = session.channel
      if (channel !== lastChannel) {
        lastChannel = channel
        lastCodec = ReliableCodec.on(channel)
        lastLane = lastCodec === null ? 0 : lastCodec.laneOf(packet)
      }

      if (lastCodec !== null) {
        PeerSender.relay(session, lastLane, encoded)
      }
    }
  }

  /**
   * Encodes a packet with the group protocol
   * @param packet what's being sent
   */
  private encodePacket(packet: object): Uint8Array {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return bytes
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
