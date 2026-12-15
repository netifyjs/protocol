import { EncoderError, SlowConsumerGuard } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { DirectSender } from '../direct/index.ts'
import { FramedSender } from '../framed/index.ts'
import { GroupMembers } from '../members/index.ts'
import type { PacketGroupOptions } from '../options/index.ts'
import { PeerSender } from '../peers/index.ts'
import { StreamSender } from '../streams/index.ts'

/**
 * Sessions that hear the same packets, each encoded once for everyone
 * @class
 */
export class PacketGroup<U = unknown> implements Iterable<Session<U>> {
  /**
   * Turns packets into bytes
   */
  private readonly protocol: Protocol

  /**
   * Member buckets, cached snapshots and slow consumer tracking
   */
  private readonly members: GroupMembers<U>

  /**
   * Delivers shared wire bytes to stream members
   */
  private readonly streams: StreamSender<U>

  /**
   * Encodes once for framed-only groups with direct codec framing
   */
  private readonly direct: DirectSender<U>

  /**
   * Delivers pre-encoded bytes to framed message members
   */
  private readonly framed: FramedSender<U>

  /**
   * Relays packets to reliable UDP peers
   */
  private readonly peers: PeerSender<U>

  /**
   * @param protocol turns packets into bytes
   * @param slow policy guard for unwritable members, or null
   */
  private constructor(protocol: Protocol, slow: SlowConsumerGuard | null) {
    this.protocol = protocol
    this.members = new GroupMembers<U>(protocol, slow)
    this.streams = new StreamSender<U>(protocol, this.members)
    this.direct = new DirectSender<U>(protocol, this.members)
    this.framed = new FramedSender<U>(protocol, this.members)
    this.peers = new PeerSender<U>(protocol, this.members)
  }

  /**
   * An empty group
   * @param protocol turns packets into bytes
   * @param options group settings
   */
  public static of<U>(
    protocol: Protocol,
    options?: PacketGroupOptions,
  ): PacketGroup<U> {
    const slow = SlowConsumerGuard.from(options?.slowConsumer)
    return new PacketGroup<U>(protocol, slow)
  }

  /**
   * How many members there are
   */
  public get size(): number {
    return this.members.size
  }

  /**
   * Packets dropped for unwritable members
   */
  public get dropped(): number {
    return this.members.dropped
  }

  /**
   * Members closed for being unwritable
   */
  public get closedSlow(): number {
    return this.members.closedSlow
  }

  /**
   * Walks the members
   */
  public *[Symbol.iterator](): Iterator<Session<U>> {
    yield* this.members
  }

  /**
   * Adds a member, who leaves again once they disconnect
   * @param session who joins
   */
  public add(session: Session<U>): this {
    this.members.add(session)
    return this
  }

  /**
   * Takes a member out, true if they were in
   * @param session who leaves
   */
  public remove(session: Session<U>): boolean {
    return this.members.remove(session)
  }

  /**
   * Whether someone is a member
   * @param session who to look for
   */
  public has(session: Session<U>): boolean {
    return this.members.has(session)
  }

  /**
   * Encodes a packet once and sends it to every member, saying how many got it
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  public send(packet: object, except: Session<U> | null = null): number {
    const total = this.members.size
    if (total === 0) return 0
    if (total === 1 && except !== null && this.members.has(except)) return 0

    const streamCount = this.members.streamCount
    const messageCount = this.members.messageCount
    const peerCount = this.members.peerCount

    if (streamCount === 0 && peerCount === 0) {
      return this.direct.sendPacket(packet, except)
    }

    if (messageCount === 0 && peerCount === 0) {
      return this.streams.sendPacket(packet, except)
    }

    const bytes = this.encodePacket(packet)
    let count = 0

    if (streamCount > 0) {
      count += this.streams.sendBytes(bytes, except)
    }

    if (messageCount > 0) {
      count += this.framed.sendBytes(bytes, except)
    }

    if (peerCount > 0) {
      count += this.peers.sendPacket(packet, bytes, except)
    }

    return count
  }

  /**
   * Sends a packet with its pre-encoded wire bytes to every member, saying how many got it
   * @param packet packet instance for lane lookup
   * @param bytes wire bytes encoded by this group's protocol
   * @param except a member to leave out, or null
   */
  public sendPreEncoded(
    packet: object,
    bytes: Uint8Array,
    except: Session<U> | null = null,
  ): number {
    const total = this.members.size
    if (total === 0) return 0
    if (total === 1 && except !== null && this.members.has(except)) return 0

    let count = 0

    if (this.members.streamCount > 0) {
      count += this.streams.sendBytes(bytes, except)
    }

    if (this.members.messageCount > 0) {
      count += this.framed.sendBytes(bytes, except)
    }

    if (this.members.peerCount > 0) {
      count += this.peers.sendPacket(packet, bytes, except)
    }

    return count
  }

  /**
   * Sends pre-encoded wire bytes to every member, saying how many got them
   * @param bytes wire bytes encoded by this group's protocol
   * @param except a member to leave out, or null
   */
  public sendEncoded(
    bytes: Uint8Array,
    except: Session<U> | null = null,
  ): number {
    const total = this.members.size
    if (total === 0) return 0
    if (total === 1 && except !== null && this.members.has(except)) return 0

    let count = 0

    if (this.members.streamCount > 0) {
      count += this.streams.sendBytes(bytes, except)
    }

    if (this.members.messageCount > 0) {
      count += this.framed.sendBytes(bytes, except)
    }

    if (this.members.peerCount > 0) {
      count += this.peers.sendEncoded(bytes, except)
    }

    return count
  }

  /**
   * Encodes a packet once and sends it to members matching a predicate
   * @param packet what matching members hear
   * @param predicate chooses which members receive the packet
   */
  public sendWhere(
    packet: object,
    predicate: (session: Session<U>) => boolean,
  ): void {
    const streamCount = this.members.streamCount
    const messageCount = this.members.messageCount
    const peerCount = this.members.peerCount

    if (streamCount === 0 && peerCount === 0) {
      if (messageCount > 0) this.direct.sendPacketWhere(packet, predicate)
      return
    }

    let bytes: Uint8Array | null = null

    if (streamCount > 0) {
      bytes = this.streams.sendWhere(packet, bytes, predicate)
    }

    if (messageCount > 0) {
      bytes = this.framed.sendBytesWhere(packet, bytes, predicate)
    }

    if (peerCount > 0) {
      this.peers.sendWhere(packet, bytes, predicate)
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
}
