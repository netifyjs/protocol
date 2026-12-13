import {
  EncoderError,
  SlowConsumerGuard,
  type Channel,
  type SlowConsumerOptions,
} from '@netifyjs/netify'

import { PacketCodec } from '../codec/index.ts'
import type { Session } from '../dispatch/session/index.ts'
import type { Protocol } from '../protocol/index.ts'
import { ReliableCodec } from '../reliable/index.ts'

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
   * Policy guard for unwritable members, or null
   */
  private readonly slow: SlowConsumerGuard | null

  /**
   * Stream and framed sessions keyed by channel, or null
   */
  private readonly byChannel: Map<Channel, Session<U>> | null

  /**
   * Bound eviction callback for slow closes
   */
  private readonly detachChannel: (channel: Channel) => void

  /**
   * @param protocol turns packets into bytes
   * @param slow policy guard for unwritable members, or null
   */
  private constructor(protocol: Protocol, slow: SlowConsumerGuard | null) {
    this.protocol = protocol
    this.streams = new Set<Session<U>>()
    this.messages = new Set<Session<U>>()
    this.peers = new Set<Session<U>>()
    this.streamList = null
    this.streamChannelList = null
    this.messageList = null
    this.messageCodecs = null
    this.peerList = null
    this.slow = slow
    this.byChannel = slow === null ? null : new Map<Channel, Session<U>>()
    this.detachChannel = (channel: Channel): void => {
      const session = this.byChannel?.get(channel)
      if (session !== undefined) this.remove(session)
    }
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
    return this.streams.size + this.messages.size + this.peers.size
  }

  /**
   * Packets dropped for unwritable members
   */
  public get dropped(): number {
    return this.slow?.dropped ?? 0
  }

  /**
   * Members closed for being unwritable
   */
  public get closedSlow(): number {
    return this.slow?.closed ?? 0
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

    this.byChannel?.set(session.channel, session)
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
      this.byChannel?.delete(session.channel)
      this.slow?.forget(session.channel)
      session.untrackGroup(this)
      return true
    }

    if (this.messages.delete(session)) {
      this.messageList = null
      this.messageCodecs = null
      this.byChannel?.delete(session.channel)
      this.slow?.forget(session.channel)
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

    if (this.streams.size === 0 && this.peers.size === 0) {
      return this.sendFramedOnly(packet, except)
    }

    const slow = this.slow
    if (slow === null) {
      const bytes = this.encodePacket(packet)
      let count = 0

      if (this.streams.size > 0) {
        count += this.sendStreamBytes(bytes, except)
      }

      if (this.messages.size > 0) {
        count += this.sendMessagesFromBytes(bytes, except)
      }

      if (this.peers.size > 0) {
        count += this.sendPeers(packet, bytes, except)
      }

      return count
    }

    let bytes: Uint8Array | null = null
    let count = 0

    if (this.streams.size > 0) {
      const channels = this.streamChannels()
      const skipped = except?.channel ?? null
      for (const channel of channels) {
        if (channel === skipped) continue
        if (
          (!channel.isWritable || slow.isTracked(channel)) &&
          !slow.check(channel, this.detachChannel)
        ) {
          continue
        }

        bytes ??= this.encodePacket(packet)
        channel.sendShared(bytes)
        count += 1
      }
    }

    if (this.messages.size > 0) {
      bytes ??= this.encodePacket(packet)
      count += this.sendMessagesFromBytes(bytes, except)
    }

    if (this.peers.size > 0) {
      bytes ??= this.encodePacket(packet)
      count += this.sendPeers(packet, bytes, except)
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
    const total = this.streams.size + this.messages.size + this.peers.size
    if (total === 0) return 0
    if (total === 1 && except !== null && this.has(except)) return 0

    let count = 0

    if (this.streams.size > 0) {
      count += this.sendStreamBytes(bytes, except)
    }

    if (this.messages.size > 0) {
      count += this.sendMessagesFromBytes(bytes, except)
    }

    if (this.peers.size > 0) {
      count += this.sendPeers(packet, bytes, except)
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
    const total = this.streams.size + this.messages.size + this.peers.size
    if (total === 0) return 0
    if (total === 1 && except !== null && this.has(except)) return 0

    let count = 0

    if (this.streams.size > 0) {
      count += this.sendStreamBytes(bytes, except)
    }

    if (this.messages.size > 0) {
      count += this.sendMessagesFromBytes(bytes, except)
    }

    if (this.peers.size > 0) {
      count += this.sendPeersEncoded(bytes, except)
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
    if (this.streams.size === 0 && this.peers.size === 0) {
      if (this.messages.size > 0) this.sendFramedOnlyWhere(packet, predicate)
      return
    }

    const slow = this.slow
    let bytes: Uint8Array | null = null

    if (this.streams.size > 0) {
      for (const session of this.streamSessions()) {
        if (!session.active || !predicate(session)) continue
        if (
          slow !== null &&
          (!session.channel.isWritable || slow.isTracked(session.channel)) &&
          !slow.check(session.channel, this.detachChannel)
        ) {
          continue
        }

        bytes ??= this.encodePacket(packet)
        session.channel.sendShared(bytes)
      }
    }

    if (this.messages.size > 0) {
      const list = this.messageSessions()
      const codecs = this.messageCodecs ?? []
      let lastCodecClass: unknown = null
      let lastRaw: Uint8Array | string | null = null
      let hasLastRaw = false
      let lastFramed: unknown = null
      let raws: Map<unknown, Uint8Array | string | null> | null = null
      let frames: Map<unknown, unknown> | null = null

      for (let index = 0; index < list.length; index++) {
        const session = list[index]
        if (session === undefined || !session.active || !predicate(session)) {
          continue
        }

        const channel = session.channel
        if (
          slow !== null &&
          (!channel.isWritable || slow.isTracked(channel)) &&
          !slow.check(channel, this.detachChannel)
        ) {
          continue
        }

        bytes ??= this.encodePacket(packet)

        const codec = codecs[index] ?? null
        if (codec === null) {
          channel.writeAndFlush(bytes)
          continue
        }

        const codecClass: unknown = codec.constructor
        if (session.directOutbound === codec) {
          let raw: Uint8Array | string | null
          const cachedRaw = raws === null ? undefined : raws.get(codecClass)
          if (codecClass === lastCodecClass && hasLastRaw) {
            raw = lastRaw
          } else if (cachedRaw !== undefined) {
            raw = cachedRaw
          } else {
            raw = codec.rawFrame(bytes)
            if (lastCodecClass === null) {
              lastCodecClass = codecClass
              lastRaw = raw
              hasLastRaw = true
            } else if (codecClass === lastCodecClass) {
              lastRaw = raw
              hasLastRaw = true
            } else {
              raws ??= new Map<unknown, Uint8Array | string | null>()
              if (hasLastRaw) raws.set(lastCodecClass, lastRaw)
              raws.set(codecClass, raw)
            }
          }

          if (raw !== null) {
            channel.queueOutbound(raw)
            channel.flushDirect()
            continue
          }
        }

        let framed: unknown
        const cached = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass && lastFramed !== null) {
          framed = lastFramed
        } else if (cached !== undefined) {
          framed = cached
        } else {
          framed = codec.frame(bytes)
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastFramed = framed
          } else if (codecClass === lastCodecClass) {
            lastFramed = framed
          } else {
            frames ??= new Map<unknown, unknown>()
            if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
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

        bytes ??= this.encodePacket(packet)

        const channel = session.channel
        if (channel !== lastChannel) {
          lastChannel = channel
          lastCodec = ReliableCodec.on(channel)
          lastLane = lastCodec === null ? 0 : lastCodec.laneOf(packet)
        }

        if (lastCodec !== null) {
          PacketGroup.relay(session, lastLane, bytes)
        }
      }
    }
  }

  /**
   * Encodes a packet with the group protocol, throwing if unknown
   * @param packet what's being sent
   */
  private encodePacket(packet: object): Uint8Array {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return bytes
  }

  /**
   * Sends pre-encoded wire bytes to stream members
   * @param bytes pre-encoded stream bytes
   * @param except a member to leave out, or null
   */
  private sendStreamBytes(
    bytes: Uint8Array,
    except: Session<U> | null,
  ): number {
    const channels = this.streamChannels()
    const slow = this.slow
    if (slow === null) {
      if (except === null) {
        for (const channel of channels) channel.sendShared(bytes)
        return channels.length
      }

      const skipped = except.channel
      let count = 0
      for (const channel of channels) {
        if (channel === skipped) continue

        channel.sendShared(bytes)
        count += 1
      }

      return count
    }

    const skipped = except?.channel ?? null
    let count = 0
    for (const channel of channels) {
      if (channel === skipped) continue
      if (
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.detachChannel)
      ) {
        continue
      }

      channel.sendShared(bytes)
      count += 1
    }

    return count
  }

  /**
   * Relays an encoded packet to reliable UDP peers
   * @param packet packet instance for lane lookup
   * @param bytes pre-encoded packet bytes
   * @param except a member to leave out, or null
   */
  private sendPeers(
    packet: object,
    bytes: Uint8Array,
    except: Session<U> | null,
  ): number {
    let lastChannel: unknown = null
    let lastCodec: ReliableCodec | null = null
    let lastLane = 0
    let count = 0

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

    return count
  }

  /**
   * Resolves a lane from wire headers once and relays bytes to reliable UDP peers
   * @param bytes pre-encoded packet bytes
   * @param except a member to leave out, or null
   */
  private sendPeersEncoded(
    bytes: Uint8Array,
    except: Session<U> | null,
  ): number {
    let inspected = false
    let type: unknown = null
    let lastChannel: unknown = null
    let lastCodec: ReliableCodec | null = null
    let lastLane = 0
    let count = 0

    for (const session of this.peerSessions()) {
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

      if (lastCodec !== null && PacketGroup.relay(session, lastLane, bytes)) {
        count += 1
      }
    }

    return count
  }

  /**
   * Encodes once for a framed-only group and delivers raw payloads where possible
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  private sendFramedOnly(packet: object, except: Session<U> | null): number {
    const list = this.messageSessions()
    const codecs = this.messageCodecs ?? []
    const slow = this.slow
    let bytes: Uint8Array | null = null
    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string> | null = null
    let frames: Map<unknown, unknown> | null = null
    let count = 0

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || session === except) continue

      const channel = session.channel
      if (
        slow !== null &&
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.detachChannel)
      ) {
        continue
      }

      const codec = codecs[index] ?? null
      if (codec === null) {
        bytes ??= this.encodePacket(packet)

        channel.writeAndFlush(bytes)
        count += 1
        continue
      }

      const codecClass: unknown = codec.constructor
      if (codec.directFrame() && codec.protocol === this.protocol) {
        let raw: Uint8Array | string
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && lastRaw !== null) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          const encoded = codec.encodeRaw(packet)
          if (encoded === null) throw new EncoderError('Packet is unknown')

          raw = encoded
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
          } else {
            raws ??= new Map<unknown, Uint8Array | string>()
            if (lastRaw !== null) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (session.directOutbound === codec) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          count += 1
          continue
        }

        let framed: unknown
        const cachedFrame = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass && lastFramed !== null) {
          framed = lastFramed
        } else if (cachedFrame !== undefined) {
          framed = cachedFrame
        } else {
          framed = codec.frameRaw(raw)
          if (codecClass === lastCodecClass) {
            lastFramed = framed
          } else {
            frames ??= new Map<unknown, unknown>()
            if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
            frames.set(codecClass, framed)
          }
        }

        channel.writeAndFlush(framed)
        count += 1
        continue
      }

      bytes ??= this.encodePacket(packet)

      let framed: unknown
      const cached = frames === null ? undefined : frames.get(codecClass)
      if (codecClass === lastCodecClass && lastFramed !== null) {
        framed = lastFramed
      } else if (cached !== undefined) {
        framed = cached
      } else {
        framed = codec.frame(bytes)
        if (lastCodecClass === null) {
          lastCodecClass = codecClass
          lastFramed = framed
        } else if (codecClass === lastCodecClass) {
          lastFramed = framed
        } else {
          frames ??= new Map<unknown, unknown>()
          if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
          frames.set(codecClass, framed)
        }
      }

      channel.writeAndFlush(framed)
      count += 1
    }

    return count
  }

  /**
   * Lazily encodes once for matching members of a framed-only group
   * @param packet what matching members hear
   * @param predicate chooses which members receive the packet
   */
  private sendFramedOnlyWhere(
    packet: object,
    predicate: (session: Session<U>) => boolean,
  ): void {
    const list = this.messageSessions()
    const codecs = this.messageCodecs ?? []
    const slow = this.slow
    let bytes: Uint8Array | null = null
    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string> | null = null
    let frames: Map<unknown, unknown> | null = null

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || !session.active || !predicate(session)) {
        continue
      }

      const channel = session.channel
      if (
        slow !== null &&
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.detachChannel)
      ) {
        continue
      }

      const codec = codecs[index] ?? null
      if (codec === null) {
        bytes ??= this.encodePacket(packet)

        channel.writeAndFlush(bytes)
        continue
      }

      const codecClass: unknown = codec.constructor
      if (codec.directFrame() && codec.protocol === this.protocol) {
        let raw: Uint8Array | string
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && lastRaw !== null) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          const encoded = codec.encodeRaw(packet)
          if (encoded === null) throw new EncoderError('Packet is unknown')

          raw = encoded
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
          } else {
            raws ??= new Map<unknown, Uint8Array | string>()
            if (lastRaw !== null) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (session.directOutbound === codec) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          continue
        }

        let framed: unknown
        const cachedFrame = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass && lastFramed !== null) {
          framed = lastFramed
        } else if (cachedFrame !== undefined) {
          framed = cachedFrame
        } else {
          framed = codec.frameRaw(raw)
          if (codecClass === lastCodecClass) {
            lastFramed = framed
          } else {
            frames ??= new Map<unknown, unknown>()
            if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
            frames.set(codecClass, framed)
          }
        }

        channel.writeAndFlush(framed)
        continue
      }

      bytes ??= this.encodePacket(packet)

      let framed: unknown
      const cached = frames === null ? undefined : frames.get(codecClass)
      if (codecClass === lastCodecClass && lastFramed !== null) {
        framed = lastFramed
      } else if (cached !== undefined) {
        framed = cached
      } else {
        framed = codec.frame(bytes)
        if (lastCodecClass === null) {
          lastCodecClass = codecClass
          lastFramed = framed
        } else if (codecClass === lastCodecClass) {
          lastFramed = framed
        } else {
          frames ??= new Map<unknown, unknown>()
          if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
          frames.set(codecClass, framed)
        }
      }

      channel.writeAndFlush(framed)
    }
  }

  /**
   * Sends pre-encoded stream bytes to framed message members
   * @param bytes pre-encoded stream bytes
   * @param except a member to leave out, or null
   */
  private sendMessagesFromBytes(
    bytes: Uint8Array,
    except: Session<U> | null,
  ): number {
    const list = this.messageSessions()
    const codecs = this.messageCodecs ?? []
    const slow = this.slow
    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let hasLastRaw = false
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string | null> | null = null
    let frames: Map<unknown, unknown> | null = null
    let count = 0

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || session === except) continue

      const channel = session.channel
      if (
        slow !== null &&
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.detachChannel)
      ) {
        continue
      }

      const codec = codecs[index] ?? null
      if (codec === null) {
        channel.writeAndFlush(bytes)
        count += 1
        continue
      }

      const codecClass: unknown = codec.constructor
      if (session.directOutbound === codec) {
        let raw: Uint8Array | string | null
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && hasLastRaw) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          raw = codec.rawFrame(bytes)
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
            hasLastRaw = true
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
            hasLastRaw = true
          } else {
            raws ??= new Map<unknown, Uint8Array | string | null>()
            if (hasLastRaw) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (raw !== null) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          count += 1
          continue
        }
      }

      let framed: unknown
      const cached = frames === null ? undefined : frames.get(codecClass)
      if (codecClass === lastCodecClass && lastFramed !== null) {
        framed = lastFramed
      } else if (cached !== undefined) {
        framed = cached
      } else {
        framed = codec.frame(bytes)
        if (lastCodecClass === null) {
          lastCodecClass = codecClass
          lastFramed = framed
        } else if (codecClass === lastCodecClass) {
          lastFramed = framed
        } else {
          frames ??= new Map<unknown, unknown>()
          if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
          frames.set(codecClass, framed)
        }
      }

      channel.writeAndFlush(framed)
      count += 1
    }

    return count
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
