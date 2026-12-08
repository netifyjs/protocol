import { ChannelGroup, EncoderError } from '@netifyjs/netify'

import { PacketCodec } from '../codec/index.ts'
import { Session } from '../dispatch/session/index.ts'
import type { Protocol } from '../protocol/index.ts'
import { ReliableCodec } from '../reliable/index.ts'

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
   * Members who take encoded packets as they are
   */
  private readonly streams: ChannelGroup

  /**
   * Members whose codec wraps each packet in a message
   */
  private readonly messages: ChannelGroup

  /**
   * Reliable UDP peers
   */
  private readonly peers: Set<Session<U>>

  /**
   * @param protocol turns packets into bytes
   */
  private constructor(protocol: Protocol) {
    this.protocol = protocol
    this.streams = new ChannelGroup()
    this.messages = new ChannelGroup()
    this.peers = new Set<Session<U>>()
  }

  /**
   * An empty group
   * @param protocol turns packets into bytes
   */
  public static of<U>(protocol: Protocol): PacketGroup<U> {
    return new PacketGroup<U>(protocol)
  }

  /**
   * How many members there are
   */
  public get size(): number {
    return this.streams.size + this.messages.size + this.peers.size
  }

  /**
   * Walks the members
   */
  public *[Symbol.iterator](): Iterator<Session<U>> {
    for (const channel of this.streams) yield Session.of<U>(channel)
    for (const channel of this.messages) yield Session.of<U>(channel)
    yield* this.peers
  }

  /**
   * Adds a member, who leaves again once they disconnect
   * @param session who joins
   */
  public add(session: Session<U>): this {
    if (this.has(session)) return this
    if (session.address !== null) throw new Error('Session has no connection')
    if (session.peer !== null) {
      this.peers.add(session)
      void session.closed.then((): void => {
        this.peers.delete(session)
      })
      return this
    }

    const channel = session.channel
    const codec = PacketCodec.on(channel)
    if (codec?.framed() === true) this.messages.add(channel)
    else this.streams.add(channel)

    return this
  }

  /**
   * Takes a member out, true if they were in
   * @param session who leaves
   */
  public remove(session: Session<U>): boolean {
    if (session.peer !== null) return this.peers.delete(session)

    const channel = session.channel
    return this.streams.remove(channel) || this.messages.remove(channel)
  }

  /**
   * Whether someone is a member
   * @param session who to look for
   */
  public has(session: Session<U>): boolean {
    if (session.peer !== null) return this.peers.has(session)

    const channel = session.channel
    return this.streams.has(channel) || this.messages.has(channel)
  }

  /**
   * Encodes a packet once and sends it to every member, saying how many got it
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  public send(packet: object, except: Session<U> | null = null): number {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    const skipped = except?.channel ?? null
    let count = 0

    if (this.streams.size > 0) {
      if (skipped === null) {
        count += this.streams.broadcast(bytes, null)
      } else {
        for (const channel of this.streams) {
          if (channel === skipped) continue

          channel.send(bytes)
          count += 1
        }
      }
    }

    if (this.messages.size > 0) {
      for (const channel of this.messages) {
        if (channel === skipped) continue

        const codec = PacketCodec.on(channel)
        channel.writeAndFlush(codec === null ? bytes : codec.frame(bytes))
        count += 1
      }
    }

    if (this.peers.size > 0) {
      for (const session of this.peers) {
        if (session === except) continue
        if (PacketGroup.relay(session, packet, bytes)) count += 1
      }
    }

    return count
  }

  /**
   * Hands a peer the encoded packet, hanging up on one too far behind to take it
   * @param session a reliable UDP peer
   * @param packet what everyone hears
   * @param bytes the packet, encoded once for everyone
   */
  private static relay(
    session: Session,
    packet: object,
    bytes: Uint8Array,
  ): boolean {
    const codec = ReliableCodec.on(session.channel)
    if (codec === null) return false

    try {
      codec.deliver(session, packet, bytes)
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
