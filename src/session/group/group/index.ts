import { SlowConsumerGuard, type SlowConsumerOptions } from '@netifyjs/netify'

import type { Session } from '../../client/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { CarriedSender } from '../carried/index.ts'
import { GroupMembers } from '../members/index.ts'
import { MessageSender } from '../messages/index.ts'
import { GroupPayload } from '../payload/index.ts'
import { PeerSender } from '../peers/index.ts'
import { StreamSender } from '../streams/index.ts'

/**
 * Settings for a packet group
 */
export type PacketGroupOptions = {
  /**
   * Backpressure policy for unwritable members
   */
  readonly slowConsumer?: SlowConsumerOptions
}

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
   * Delivers to members that take whole messages
   */
  private readonly messages: MessageSender<U>

  /**
   * Relays packets to reliable UDP peers
   */
  private readonly peers: PeerSender<U>

  /**
   * Sends to members that can outlive their connection
   */
  private readonly carried: CarriedSender<U>

  /**
   * @param protocol turns packets into bytes
   * @param slow policy guard for unwritable members, or null
   */
  private constructor(protocol: Protocol, slow: SlowConsumerGuard | null) {
    this.protocol = protocol
    this.members = new GroupMembers<U>(protocol, slow)
    this.streams = new StreamSender<U>(this.members)
    this.messages = new MessageSender<U>(this.members)
    this.peers = new PeerSender<U>(protocol, this.members)
    this.carried = new CarriedSender<U>(this.members)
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
    if (this.members.size === 0) return 0
    if (this.protocol.watchers !== null) {
      return this.deliver(new GroupPayload(this.protocol, packet, null), except)
    }

    if (this.members.streamsOnly) {
      return this.streams.broadcast(this.protocol, packet, except)
    }

    const codec = this.members.shared
    if (codec !== null) return this.messages.broadcast(packet, codec, except)

    return this.deliver(new GroupPayload(this.protocol, packet, null), except)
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
    return this.deliver(new GroupPayload(this.protocol, packet, bytes), except)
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
    return this.deliver(new GroupPayload(this.protocol, null, bytes), except)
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
    if (this.protocol.watchers !== null) {
      this.sendChosen(packet, predicate)
      return
    }

    this.sendTo(new GroupPayload(this.protocol, packet, null), predicate)
  }

  /**
   * Sends to matching members and shows who they were
   * @param packet what matching members hear
   * @param predicate chooses which members receive the packet
   */
  private sendChosen(
    packet: object,
    predicate: (session: Session<U>) => boolean,
  ): void {
    const chosen = new Set<Session>()
    const payload = new GroupPayload(this.protocol, packet, null)
    this.sendTo(payload, (session: Session<U>): boolean => {
      const isChosen = predicate(session)
      if (isChosen) chosen.add(session)

      return isChosen
    })

    if (chosen.size === 0) return
    this.show(payload, chosen.size, (session: Session): boolean =>
      chosen.has(session),
    )
  }

  /**
   * Shows a payload to whoever watches the protocol
   * @param payload what was sent
   * @param count how many got it
   * @param includes whether a session is among them
   */
  private show(
    payload: GroupPayload,
    count: number,
    includes: (session: Session) => boolean,
  ): void {
    for (const watcher of this.protocol.watchers ?? []) {
      watcher.sent(payload.packet, payload.bytes, count, includes)
    }
  }

  /**
   * Hands a payload to every kind of member that matches
   * @param payload what matching members hear
   * @param predicate chooses which members receive it
   */
  private sendTo(
    payload: GroupPayload,
    predicate: (session: Session<U>) => boolean,
  ): void {
    if (this.members.carriedCount > 0) {
      this.carried.sendWhere(payload, predicate)
    }

    if (this.members.streamCount > 0) this.streams.sendWhere(payload, predicate)
    if (this.members.messageCount > 0) {
      this.messages.sendWhere(payload, predicate)
    }

    if (this.members.peerCount > 0) this.peers.sendWhere(payload, predicate)
  }

  /**
   * Hands a payload to every kind of member and counts who got it
   * @param payload what everyone hears
   * @param except a member to leave out, or null
   */
  private deliver(payload: GroupPayload, except: Session<U> | null): number {
    const members = this.members
    if (members.size === 1 && except !== null && members.has(except)) return 0

    let count = 0
    if (members.carriedCount > 0) count += this.carried.send(payload, except)
    if (members.streamCount > 0) count += this.streams.send(payload, except)
    if (members.messageCount > 0) count += this.messages.send(payload, except)
    if (members.peerCount > 0) count += this.peers.send(payload, except)
    if (count > 0 && this.protocol.watchers !== null) {
      this.show(
        payload,
        count,
        (session: Session): boolean =>
          session !== except && members.has(session as Session<U>),
      )
    }

    return count
  }
}
