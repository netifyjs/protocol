import type { Channel, SlowConsumerGuard } from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Session } from '../../client/index.ts'
import type { Protocol } from '../../../protocol/index.ts'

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
   * Whether every message member has the same kind of codec
   */
  public uniform: boolean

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
   * Members that can outlive their connection
   */
  private readonly carried: Set<Session<U>>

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
   * Pipeline versions aligned with messageList, or null
   */
  private messageVersions: number[] | null

  /**
   * Codec the whole group shares, or null
   */
  private common: PacketCodec | null

  /**
   * Whether every member is a stream with no slow consumer guard
   */
  private onlyStreams: boolean

  /**
   * Whether the shared codec is up to date
   */
  private settled: boolean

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
    this.uniform = false
    this.streams = new Set<Session<U>>()
    this.messages = new Set<Session<U>>()
    this.peers = new Set<Session<U>>()
    this.carried = new Set<Session<U>>()
    this.streamList = null
    this.streamChannelList = null
    this.messageList = null
    this.messageCodecs = null
    this.messageVersions = null
    this.common = null
    this.onlyStreams = false
    this.settled = false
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
    return (
      this.streams.size +
      this.messages.size +
      this.peers.size +
      this.carried.size
    )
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
   * How many members can outlive their connection
   */
  public get carriedCount(): number {
    return this.carried.size
  }

  /**
   * Codec every member can be sent to through, or null
   */
  public get shared(): PacketCodec | null {
    if (!this.settled || this.messagesStale()) this.settle()

    return this.common
  }

  /**
   * Whether every member is a stream with no slow consumer guard
   */
  public get streamsOnly(): boolean {
    if (!this.settled) this.settle()

    return this.onlyStreams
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
    yield* this.carried
  }

  /**
   * Adds a member to the right bucket and registers disconnect cleanup
   * @param session who joins
   */
  public add(session: Session<U>): void {
    if (!session.active) return
    if (this.has(session)) return
    if (session.address !== null) throw new Error('Session has no connection')

    this.settled = false

    if (session.internals.carrier !== null) {
      this.carried.add(session)
      session.internals.trackGroup(this)
      return
    }

    if (session.peer !== null) {
      this.peers.add(session)
      this.peerList = null
      session.internals.trackGroup(this)
      return
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      this.messages.add(session)
      this.messageList = null
      this.messageCodecs = null
      this.messageVersions = null
    } else {
      this.streams.add(session)
      this.streamList = null
      this.streamChannelList = null
    }

    this.byChannel?.set(session.channel, session)
    session.internals.trackGroup(this)
  }

  /**
   * Takes a member out, true if they were in
   * @param session who leaves
   */
  public remove(session: Session<U>): boolean {
    this.settled = false

    if (this.carried.delete(session)) {
      this.slow?.forget(session.channel)
      session.internals.untrackGroup(this)
      return true
    }

    if (session.peer !== null) {
      if (!this.peers.delete(session)) return false

      this.peerList = null
      session.internals.untrackGroup(this)
      return true
    }

    if (this.streams.delete(session)) {
      this.streamList = null
      this.streamChannelList = null
      this.byChannel?.delete(session.channel)
      this.slow?.forget(session.channel)
      session.internals.untrackGroup(this)
      return true
    }

    if (this.messages.delete(session)) {
      this.messageList = null
      this.messageCodecs = null
      this.messageVersions = null
      this.byChannel?.delete(session.channel)
      this.slow?.forget(session.channel)
      session.internals.untrackGroup(this)
      return true
    }

    return false
  }

  /**
   * Whether someone is a member
   * @param session who to look for
   */
  public has(session: Session<U>): boolean {
    if (this.carried.has(session)) return true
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
    if (this.messageList === null || this.messagesStale()) {
      this.syncMessages()
      this.settled = false
    }

    return this.messageList ?? []
  }

  /**
   * WebSocket sessions as they were last looked up
   */
  public get listedMessages(): readonly Session<U>[] {
    return this.messageList ?? []
  }

  /**
   * Codec of each listed WebSocket session
   */
  public get listedCodecs(): readonly (PacketCodec | null)[] {
    return this.messageCodecs ?? []
  }

  /**
   * Whether a member keeps up well enough to be sent more
   * @param channel member's connection
   */
  public admits(channel: Channel): boolean {
    const slow = this.slow
    if (slow === null) return true
    if (channel.isWritable && !slow.isTracked(channel)) return true

    return slow.check(channel, this.detachChannel)
  }

  /**
   * Whether a resumable member may be sent more
   * @param session member to check
   */
  public admitsCarried(session: Session<U>): boolean {
    const { slow } = this
    const { channel } = session
    if (slow === null || session.peer !== null || session.dropped) return true
    if (channel.isWritable && !slow.isTracked(channel)) return true

    return slow.check(channel, (): void => {
      void session.close()
    })
  }

  /**
   * Members that can outlive their connection
   */
  public carriedSessions(): Iterable<Session<U>> {
    return this.carried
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
   * Works out which fast broadcast path the group can take
   */
  private settle(): void {
    if (this.messages.size === 0) {
      this.common = null
      this.onlyStreams =
        this.slow === null &&
        this.peers.size === 0 &&
        this.carried.size === 0 &&
        this.streams.size > 0
      this.settled = true
      return
    }

    if (
      this.messageList === null ||
      this.messageCodecs === null ||
      this.messagesStale()
    ) {
      this.syncMessages()
    }

    const others = this.streams.size + this.peers.size + this.carried.size
    const codecs = this.messageCodecs ?? []
    const first = codecs[0] ?? null
    const shareable =
      this.slow === null &&
      others === 0 &&
      this.uniform &&
      codecs.every(
        (codec: PacketCodec | null): boolean =>
          codec?.directFrame() === true && codec.protocol === this.protocol,
      )

    this.common = shareable ? first : null
    this.onlyStreams = false
    this.settled = true
  }

  /**
   * Whether any framed member's pipeline changed since the last snapshot
   */
  private messagesStale(): boolean {
    if (this.messages.size === 0) return false

    const list = this.messageList
    const versions = this.messageVersions
    if (list === null || versions === null) return true

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined) continue
      if (session.channel.pipeline.version !== versions[index]) return true
    }

    return false
  }

  /**
   * Rebuilds the aligned framed session, codec and pipeline version snapshots
   */
  private syncMessages(): void {
    const list = Array.from<Session<U>>(this.messages)
    const length = list.length
    const codecs = new Array<PacketCodec | null>(length)
    const versions = new Array<number>(length)

    for (let index = 0; index < length; index++) {
      const session = list[index]
      if (session === undefined) {
        codecs[index] = null
        versions[index] = -1
        continue
      }

      const channel = session.channel
      const codec = PacketCodec.on(channel)
      codecs[index] = codec?.framed() === true ? codec : null
      versions[index] = channel.pipeline.version
    }

    this.messageList = list
    this.messageCodecs = codecs
    this.messageVersions = versions

    const first = codecs[0] ?? null
    const owner: unknown = first?.constructor
    const firstProtocol = first?.protocol
    this.uniform =
      first !== null &&
      codecs.every(
        (codec: PacketCodec | null): boolean =>
          codec !== null &&
          codec.constructor === owner &&
          codec.protocol === firstProtocol,
      )
  }
}
