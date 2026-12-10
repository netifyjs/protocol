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
   * Cached flat snapshot of stream sessions, or null
   */
  private streamList: Session<U>[] | null

  /**
   * Cached flat snapshot of framed message sessions, or null
   */
  private messageList: Session<U>[] | null

  /**
   * Cached flat snapshot of reliable UDP peer sessions, or null
   */
  private peerList: Session<U>[] | null

  /**
   * @param protocol turns packets into bytes
   */
  private constructor(protocol: Protocol) {
    this.protocol = protocol
    this.streams = new ChannelGroup()
    this.messages = new ChannelGroup()
    this.peers = new Set<Session<U>>()
    this.streamList = null
    this.messageList = null
    this.peerList = null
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
    yield* this.streamSessions()
    yield* this.messageSessions()
    yield* this.peerSessions()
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
      this.peerList = null
      void session.closed.then((): void => {
        if (this.peers.delete(session)) this.peerList = null
      })
      return this
    }

    const channel = session.channel
    const codec = PacketCodec.on(channel)
    if (codec?.framed() === true) {
      this.messages.add(channel)
      this.messageList = null
      void channel.closed.then((): void => {
        this.messageList = null
      })
    } else {
      this.streams.add(channel)
      this.streamList = null
      void channel.closed.then((): void => {
        this.streamList = null
      })
    }

    return this
  }

  /**
   * Takes a member out, true if they were in
   * @param session who leaves
   */
  public remove(session: Session<U>): boolean {
    if (session.peer !== null) {
      if (!this.peers.delete(session)) return false

      this.peerList = null
      return true
    }

    const channel = session.channel
    if (this.streams.remove(channel)) {
      this.streamList = null
      return true
    }

    if (this.messages.remove(channel)) {
      this.messageList = null
      return true
    }

    return false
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
      count +=
        skipped === null
          ? this.streams.broadcast(bytes, null)
          : this.streams.broadcastExcept(bytes, skipped)
    }

    if (this.messages.size > 0) {
      let lastCodecClass: unknown = null
      let lastFrame: unknown = null
      let frames: Map<unknown, unknown> | null = null

      for (const channel of this.messages) {
        if (channel === skipped) continue

        const codec = PacketCodec.on(channel)
        if (codec === null) {
          channel.writeAndFlush(bytes)
          count += 1
          continue
        }

        const codecClass: unknown = codec.constructor
        let framed: unknown
        const cached = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass) {
          framed = lastFrame
        } else if (cached !== undefined) {
          framed = cached
        } else {
          framed = codec.frame(bytes)
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastFrame = framed
          } else {
            frames ??= new Map<unknown, unknown>([[lastCodecClass, lastFrame]])
            frames.set(codecClass, framed)
          }
        }

        channel.writeAndFlush(framed)
        count += 1
      }
    }

    if (this.peers.size > 0) {
      let lastChannel: unknown = null
      let lastCodec: ReliableCodec | null = null
      let lastLane = 0

      for (const session of this.peers) {
        if (session === except) continue

        const channel = session.channel
        if (channel !== lastChannel) {
          lastChannel = channel
          lastCodec = ReliableCodec.on(channel)
          lastLane = lastCodec === null ? 0 : lastCodec.laneOf(packet)
        }

        if (lastCodec !== null && PacketGroup.relay(session, lastLane, bytes)) {
          count += 1
        }
      }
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
    let bytes: Uint8Array | null = null
    const encode = (): Uint8Array => {
      if (bytes !== null) return bytes

      bytes = this.protocol.encode(packet)
      if (bytes === null) throw new EncoderError('Packet is unknown')

      return bytes
    }

    if (this.streams.size > 0) {
      for (const session of this.streamSessions()) {
        if (!session.active || !predicate(session)) continue

        session.channel.send(encode())
      }
    }

    if (this.messages.size > 0) {
      let lastCodecClass: unknown = null
      let lastFrame: unknown = null
      let frames: Map<unknown, unknown> | null = null

      for (const session of this.messageSessions()) {
        if (!session.active || !predicate(session)) continue

        const channel = session.channel
        const encoded = encode()
        const codec = PacketCodec.on(channel)
        if (codec === null) {
          channel.writeAndFlush(encoded)
          continue
        }

        const codecClass: unknown = codec.constructor
        let framed: unknown
        const cached = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass) {
          framed = lastFrame
        } else if (cached !== undefined) {
          framed = cached
        } else {
          framed = codec.frame(encoded)
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastFrame = framed
          } else {
            frames ??= new Map<unknown, unknown>([[lastCodecClass, lastFrame]])
            frames.set(codecClass, framed)
          }
        }

        channel.writeAndFlush(framed)
      }
    }

    if (this.peers.size > 0) {
      let lastChannel: unknown = null
      let lastCodec: ReliableCodec | null = null
      let lastLane = 0

      for (const session of this.peerSessions()) {
        if (!session.active || !predicate(session)) continue

        const encoded = encode()
        const channel = session.channel
        if (channel !== lastChannel) {
          lastChannel = channel
          lastCodec = ReliableCodec.on(channel)
          lastLane = lastCodec === null ? 0 : lastCodec.laneOf(packet)
        }

        if (lastCodec !== null) {
          PacketGroup.relay(session, lastLane, encoded)
        }
      }
    }
  }

  /**
   * Flat snapshot of stream members, rebuilt after membership changes
   */
  private streamSessions(): readonly Session<U>[] {
    if (this.streamList !== null) return this.streamList

    const list: Session<U>[] = []
    for (const channel of this.streams) list.push(Session.of<U>(channel))

    this.streamList = list
    return list
  }

  /**
   * Flat snapshot of framed message members, rebuilt after membership changes
   */
  private messageSessions(): readonly Session<U>[] {
    if (this.messageList !== null) return this.messageList

    const list: Session<U>[] = []
    for (const channel of this.messages) list.push(Session.of<U>(channel))

    this.messageList = list
    return list
  }

  /**
   * Flat snapshot of reliable UDP peer members, rebuilt after membership changes
   */
  private peerSessions(): readonly Session<U>[] {
    if (this.peerList !== null) return this.peerList

    this.peerList = Array.from(this.peers)
    return this.peerList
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
