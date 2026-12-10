import { EncoderError, type Channel } from '@netifyjs/netify'

import { PacketCodec } from '../codec/index.ts'
import type { Session } from '../dispatch/session/index.ts'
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
  private readonly streams: Set<Session<U>>

  /**
   * Members whose codec wraps each packet in a message
   */
  private readonly messages: Set<Session<U>>

  /**
   * Reliable UDP peers
   */
  private readonly peers: Set<Session<U>>

  /**
   * Cached flat snapshot of stream sessions, or null
   */
  private streamList: Session<U>[] | null

  /**
   * Cached flat snapshot of stream channels, or null
   */
  private streamChannelList: Channel[] | null

  /**
   * Cached flat snapshot of framed message sessions, or null
   */
  private messageList: Session<U>[] | null

  /**
   * Cached codecs aligned with messageList, or null
   */
  private messageCodecs: (PacketCodec | null)[] | null

  /**
   * Cached flat snapshot of reliable UDP peer sessions, or null
   */
  private peerList: Session<U>[] | null

  /**
   * @param protocol turns packets into bytes
   */
  private constructor(protocol: Protocol) {
    this.protocol = protocol
    this.streams = new Set<Session<U>>()
    this.messages = new Set<Session<U>>()
    this.peers = new Set<Session<U>>()
    this.streamList = null
    this.streamChannelList = null
    this.messageList = null
    this.messageCodecs = null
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
    if (!session.active) return this
    if (this.has(session)) return this
    if (session.address !== null) throw new Error('Session has no connection')

    if (session.peer !== null) {
      this.peers.add(session)
      this.peerList = null
      session.trackGroup(this)
      return this
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      this.messages.add(session)
      this.messageList = null
      this.messageCodecs = null
    } else {
      this.streams.add(session)
      this.streamList = null
      this.streamChannelList = null
    }

    session.trackGroup(this)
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
      session.untrackGroup(this)
      return true
    }

    if (this.streams.delete(session)) {
      this.streamList = null
      this.streamChannelList = null
      session.untrackGroup(this)
      return true
    }

    if (this.messages.delete(session)) {
      this.messageList = null
      this.messageCodecs = null
      session.untrackGroup(this)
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

    return this.streams.has(session) || this.messages.has(session)
  }

  /**
   * Encodes a packet once and sends it to every member, saying how many got it
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  public send(packet: object, except: Session<U> | null = null): number {
    const total = this.streams.size + this.messages.size + this.peers.size
    if (total === 0) return 0
    if (total === 1 && except !== null && this.has(except)) return 0

    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    let count = 0

    if (this.streams.size > 0) {
      const channels = this.streamChannels()
      if (except === null) {
        for (const channel of channels) channel.send(bytes)
        count += channels.length
      } else {
        const skipped = except.channel
        for (const channel of channels) {
          if (channel === skipped) continue

          channel.send(bytes)
          count += 1
        }
      }
    }

    if (this.messages.size > 0) {
      const list = this.messageSessions()
      const codecs = this.messageCodecs ?? []
      let lastCodecClass: unknown = null
      let lastFrame: unknown = null
      let frames: Map<unknown, unknown> | null = null

      for (let index = 0; index < list.length; index++) {
        const session = list[index]
        if (session === undefined || session === except) continue

        const channel = session.channel
        const codec = codecs[index] ?? null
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

      for (const session of this.peerSessions()) {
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
      const list = this.messageSessions()
      const codecs = this.messageCodecs ?? []
      let lastCodecClass: unknown = null
      let lastFrame: unknown = null
      let frames: Map<unknown, unknown> | null = null

      for (let index = 0; index < list.length; index++) {
        const session = list[index]
        if (session === undefined || !session.active || !predicate(session)) {
          continue
        }

        const channel = session.channel
        const encoded = encode()
        const codec = codecs[index] ?? null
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

    this.streamList = Array.from<Session<U>>(this.streams)
    return this.streamList
  }

  /**
   * Flat snapshot of stream channels, rebuilt after membership changes
   */
  private streamChannels(): readonly Channel[] {
    if (this.streamChannelList !== null) return this.streamChannelList

    const list: Channel[] = []
    for (const session of this.streams) list.push(session.channel)

    this.streamChannelList = list
    return list
  }

  /**
   * Flat snapshot of framed message members and codecs, rebuilt after membership changes
   */
  private messageSessions(): readonly Session<U>[] {
    if (this.messageList !== null) return this.messageList

    const list = Array.from<Session<U>>(this.messages)
    const codecs = new Array<PacketCodec | null>(list.length)
    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      codecs[index] =
        session === undefined ? null : PacketCodec.on(session.channel)
    }

    this.messageList = list
    this.messageCodecs = codecs
    return list
  }

  /**
   * Flat snapshot of reliable UDP peer members, rebuilt after membership changes
   */
  private peerSessions(): readonly Session<U>[] {
    if (this.peerList !== null) return this.peerList

    this.peerList = Array.from<Session<U>>(this.peers)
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
