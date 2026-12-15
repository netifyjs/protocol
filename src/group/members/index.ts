import type { Channel, SlowConsumerGuard } from '@netifyjs/netify'

import { PacketCodec } from '../../codec/index.ts'
import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'

/**
 * Member buckets, cached snapshots and slow consumer tracking for a group
 * @class
 */
export class GroupMembers<U = unknown> implements Iterable<Session<U>> {
  /**
   * Protocol shared by this group
   */
  private readonly protocol: Protocol

  /**
   * Policy guard for unwritable members, or null
   */
  public readonly slow: SlowConsumerGuard | null

  /**
   * Bound eviction callback for slow closes
   */
  public readonly detachChannel: (channel: Channel) => void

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
   * Representative codec shared by every framed direct member, or null
   */
  private uniformDirect: PacketCodec | null

  /**
   * Cached flat snapshot of reliable UDP peer sessions, or null
   */
  private peerList: Session<U>[] | null

  /**
   * Stream and framed sessions keyed by channel, or null
   */
  private readonly byChannel: Map<Channel, Session<U>> | null

  /**
   * @param protocol turns packets into bytes
   * @param slow policy guard for unwritable members, or null
   */
  public constructor(protocol: Protocol, slow: SlowConsumerGuard | null) {
    this.protocol = protocol
    this.slow = slow
    this.streams = new Set<Session<U>>()
    this.messages = new Set<Session<U>>()
    this.peers = new Set<Session<U>>()
    this.streamList = null
    this.streamChannelList = null
    this.messageList = null
    this.messageCodecs = null
    this.uniformDirect = null
    this.peerList = null
    this.byChannel = slow === null ? null : new Map<Channel, Session<U>>()
    this.detachChannel = (channel: Channel): void => {
      const session = this.byChannel?.get(channel)
      if (session !== undefined) this.remove(session)
    }
  }

  /**
   * How many members there are
   */
  public get size(): number {
    return this.streams.size + this.messages.size + this.peers.size
  }

  /**
   * How many stream members there are
   */
  public get streamCount(): number {
    return this.streams.size
  }

  /**
   * How many framed message members there are
   */
  public get messageCount(): number {
    return this.messages.size
  }

  /**
   * How many reliable UDP peer members there are
   */
  public get peerCount(): number {
    return this.peers.size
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
   * Adds a member to the right bucket and registers disconnect cleanup
   * @param session who joins
   */
  public add(session: Session<U>): void {
    if (!session.active) return
    if (this.has(session)) return
    if (session.address !== null) throw new Error('Session has no connection')

    if (session.peer !== null) {
      this.peers.add(session)
      this.peerList = null
      session.trackGroup(this)
      return
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      this.messages.add(session)
      this.messageList = null
      this.messageCodecs = null
      this.uniformDirect = null
    } else {
      this.streams.add(session)
      this.streamList = null
      this.streamChannelList = null
    }

    this.byChannel?.set(session.channel, session)
    session.trackGroup(this)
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
      this.uniformDirect = null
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
   * Flat snapshot of stream members, rebuilt after membership changes
   */
  public streamSessions(): readonly Session<U>[] {
    if (this.streamList !== null) return this.streamList

    this.streamList = Array.from<Session<U>>(this.streams)
    return this.streamList
  }

  /**
   * Flat snapshot of stream channels, rebuilt after membership changes
   */
  public streamChannels(): readonly Channel[] {
    if (this.streamChannelList !== null) return this.streamChannelList

    const list: Channel[] = []
    for (const session of this.streams) list.push(session.channel)

    this.streamChannelList = list
    return list
  }

  /**
   * Flat snapshot of framed message members, rebuilt after membership changes
   */
  public messageSessions(): readonly Session<U>[] {
    if (this.messageList === null) this.syncMessages()

    return this.messageList ?? []
  }

  /**
   * Cached codecs aligned with the framed message snapshot
   */
  public messageCodecList(): readonly (PacketCodec | null)[] {
    if (this.messageCodecs === null) this.syncMessages()

    return this.messageCodecs ?? []
  }

  /**
   * Representative direct codec shared by all framed members, or null
   */
  public uniformDirectCodec(): PacketCodec | null {
    if (this.messageCodecs === null) this.syncMessages()

    return this.uniformDirect
  }

  /**
   * Flat snapshot of reliable UDP peer members, rebuilt after membership changes
   */
  public peerSessions(): readonly Session<U>[] {
    if (this.peerList !== null) return this.peerList

    this.peerList = Array.from<Session<U>>(this.peers)
    return this.peerList
  }

  /**
   * Rebuilds the aligned framed session and codec snapshots
   */
  private syncMessages(): void {
    const list = Array.from<Session<U>>(this.messages)
    const codecs = new Array<PacketCodec | null>(list.length)
    let uniform: PacketCodec | null = null
    let uniformClass: unknown = null
    let uniformValid = list.length > 0

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      const codec =
        session === undefined ? null : PacketCodec.on(session.channel)
      codecs[index] = codec
      if (!uniformValid) continue

      if (
        codec === null ||
        !codec.directFrame() ||
        codec.protocol !== this.protocol
      ) {
        uniformValid = false
        uniform = null
        continue
      }

      const codecClass: unknown = codec.constructor
      if (uniformClass === null) {
        uniformClass = codecClass
        uniform = codec
      } else if (codecClass !== uniformClass) {
        uniformValid = false
        uniform = null
      }
    }

    this.messageList = list
    this.messageCodecs = codecs
    this.uniformDirect = uniformValid ? uniform : null
  }
}
