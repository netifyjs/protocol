import {
  AttributeKey,
  ByteBuf,
  ShutdownEvent,
  type Channel,
  type ChannelHandler,
  type ChannelSetup,
  type Logger,
} from '@netifyjs/netify'

import { Batch, type BatchVisitor } from '../batch/index.ts'
import { Courier } from '../courier/index.ts'
import { HostedChannel } from '../hosted/index.ts'
import { type OutletSink, TunnelOutlet } from '../outlet/index.ts'
import { Pending } from '../pending/index.ts'
import type { Portable, Reach } from '../portable/index.ts'
import { TunnelRelay } from '../relay/index.ts'
import { TunnelTransport } from '../transport/index.ts'

/**
 * What a tunnel is built from
 */
export type TunnelOptions<S> = {
  /**
   * Carries the sessions' bytes between shards
   */
  readonly courier: Courier

  /**
   * The protocol's side of a move
   */
  readonly portable: Portable<S>

  /**
   * Builds the pipeline of sessions moved here, or null
   */
  readonly setup: ChannelSetup | null

  /**
   * Hears about sessions that failed to start
   */
  readonly logger: Logger
}

/**
 * A session living here whose client is on another shard
 */
export type Hosted = {
  /**
   * Shard the client is connected to
   */
  readonly front: number

  /**
   * The session's id on that shard
   */
  readonly id: number

  /**
   * How the client's own connection takes a broadcast
   */
  readonly reach: Reach

  /**
   * The connection handlers see
   */
  readonly channel: Channel

  /**
   * Stands in for its socket
   */
  readonly transport: TunnelTransport
}

/**
 * A client here whose session lives on another shard
 */
type Fronted = {
  /**
   * The session's id on this shard
   */
  readonly id: number

  /**
   * Shard the session lives on
   */
  readonly shard: number

  /**
   * The client's connection
   */
  readonly channel: Channel

  /**
   * Passes bytes both ways
   */
  readonly relay: TunnelRelay

  /**
   * How the client's connection takes a broadcast
   */
  readonly reach: Reach

  /**
   * Whether the session is over
   */
  ended: boolean
}

/**
 * A move as it crosses the link
 */
type Opening<S> = {
  /**
   * The session's id on the client's shard
   */
  readonly id: number

  /**
   * Where the client connected from
   */
  readonly address: string

  /**
   * Port the client connected from
   */
  readonly port: number

  /**
   * How the client's own connection takes a broadcast
   */
  readonly reach: Reach

  /**
   * What the session knew before it moved
   */
  readonly state: S

  /**
   * The first bytes the session reads
   */
  readonly bytes: Uint8Array
}

/**
 * Word of a server stop on its way to the session's shard
 */
type Stopping = readonly [id: number, deadline: number]

/**
 * Moves sessions to the shard that owns their state and keeps their sockets where they are
 * @class
 */
export class Tunnel<S = unknown> {
  /**
   * Marks a connection whose client is on another shard
   */
  private static readonly hosted: AttributeKey<boolean> =
    new AttributeKey<boolean>('netify:protocol:scale:hosted')

  /**
   * Bytes a session id takes in front of a payload
   */
  private static readonly ID: number = 4

  /**
   * Carries the sessions' bytes between shards
   */
  private readonly courier: Courier

  /**
   * The protocol's side of a move
   */
  private readonly portable: Portable<S>

  /**
   * Builds the pipeline of sessions moved here, or null
   */
  private readonly setup: ChannelSetup | null

  /**
   * Hears about sessions that failed to start
   */
  private readonly logger: Logger

  /**
   * Clients here whose sessions live elsewhere, by id
   */
  private readonly fronted: Map<number, Fronted>

  /**
   * Sessions living here, by client shard and id
   */
  private readonly guests: Map<number, Map<number, Hosted>>

  /**
   * Sessions living here, by the connection handlers see
   */
  private readonly hosts: Map<Channel, Hosted>

  /**
   * Bound for the link's watcher list
   */
  private readonly lost: (shard: number) => void

  /**
   * Clients with broadcast bytes waiting to leave
   */
  private readonly touched: Set<Channel>

  /**
   * Sends the broadcast bytes that wait
   */
  private readonly flusher: () => void

  /**
   * Replies waiting to go back to the clients' shards
   */
  private readonly downs: Pending

  /**
   * Client bytes waiting to go to the sessions' shards
   */
  private readonly ups: Pending

  /**
   * Hands one entry of an arriving batch to its client
   */
  private readonly delivering: BatchVisitor

  /**
   * Hands one entry of an arriving batch to its session
   */
  private readonly arriving: BatchVisitor

  /**
   * Last session id used
   */
  private last: number

  /**
   * @param options what the tunnel is built from
   */
  private constructor(options: TunnelOptions<S>) {
    this.courier = options.courier
    this.portable = options.portable
    this.setup = options.setup
    this.logger = options.logger
    this.fronted = new Map<number, Fronted>()
    this.guests = new Map<number, Map<number, Hosted>>()
    this.hosts = new Map<Channel, Hosted>()
    this.last = 0
    this.lost = (shard: number): void => {
      this.abandon(shard)
    }
    this.touched = new Set<Channel>()
    this.flusher = (): void => {
      for (const channel of this.touched) channel.flushEncoded()

      this.touched.clear()
    }
    this.downs = Pending.of(
      this.courier,
      'down',
      (front: number, ids: readonly number[]): void => {
        this.lose(front, ids)
      },
    )
    this.ups = Pending.of(
      this.courier,
      'up',
      (_shard: number, ids: readonly number[]): void => {
        this.strand(ids)
      },
    )
    this.delivering = (
      id: number,
      bytes: Uint8Array,
      start: number,
      size: number,
    ): void => {
      this.fronted.get(id)?.relay.deliver(bytes, start, size)
    }
    this.arriving = (
      id: number,
      bytes: Uint8Array,
      start: number,
      size: number,
      from: number,
    ): void => {
      const guest = this.guests.get(from)?.get(id)
      if (guest === undefined) return

      void guest.channel.handleMessage(
        new ByteBuf(
          bytes,
          size,
          ByteBuf.defaultMaxCapacity,
          start,
          start + size,
        ),
        size,
      )
    }

    this.courier
      .on('open', (data: unknown, from: number): void => {
        this.host(data as Opening<S>, from)
      })
      .onBytes('up', (bytes: Uint8Array, from: number): void => {
        Batch.read(bytes, from, this.arriving)
      })
      .on('stop', (data: unknown, from: number): void => {
        const [id, deadline] = data as Stopping
        this.warn(this.guests.get(from)?.get(id), deadline)
      })
      .on('close', (data: unknown, from: number): void => {
        const guest = this.guests.get(from)?.get(data as number)
        if (guest !== undefined) this.evict(guest, false)
      })
      .onBytes('down', (bytes: Uint8Array, from: number): void => {
        Batch.read(bytes, from, this.delivering)
      })
      .onBytes('share', (bytes: Uint8Array): void => {
        this.hand(bytes)
      })
      .on('end', (data: unknown): void => {
        const session = this.fronted.get(data as number)
        if (session !== undefined) this.cut(session, false)
      })
    this.courier
      .answer('alive', (id: unknown): boolean => this.fronted.has(id as number))
      .watch(this.lost)
  }

  /**
   * A tunnel with no sessions
   * @param options what the tunnel is built from
   */
  public static of<S>(options: TunnelOptions<S>): Tunnel<S> {
    return new Tunnel<S>(options)
  }

  /**
   * Whether a connection's client is on another shard
   * @param channel the connection handlers see
   */
  public static carries(channel: Channel): boolean {
    return channel.attributes.get<boolean>(Tunnel.hosted) === true
  }

  /**
   * Hands a client's session to another shard
   * @param channel the client's connection
   * @param shard where the session will live
   * @param bytes the first bytes the session reads there
   */
  public move(channel: Channel, shard: number, bytes: Uint8Array): void {
    const id = ++this.last
    const relay = new TunnelRelay({
      /**
       * Passes the client's bytes on
       * @param read what arrived
       */
      read: (source: Uint8Array, start: number, size: number): void => {
        this.up(id, source, start, size)
      },
      /**
       * Passes on word of a server stop
       * @param deadline clock time it gives up, in ms
       */
      stopping: (deadline: number): void => {
        const stopping: Stopping = [id, deadline]
        this.courier.tell(shard, 'stop', stopping)
      },
      /**
       * Ends the session with its client
       */
      closed: (): void => {
        const gone = this.fronted.get(id)
        if (gone !== undefined) this.cut(gone, true)
      },
    })
    const reach = this.portable.reach(channel)
    const session: Fronted = { id, shard, channel, relay, reach, ended: false }
    const opening: Opening<S> = {
      id,
      address: channel.remoteAddress,
      port: channel.remotePort,
      reach,
      state: this.portable.carry(channel),
      bytes,
    }

    this.fronted.set(id, session)
    if (!this.courier.send(shard, 'open', opening)) {
      this.cut(session, false)
      return
    }

    const pipeline = channel.pipeline
    pipeline.addLast<TunnelRelay>(this.courier.topic('relay'), relay)

    for (const name of pipeline.names().reverse()) {
      const handler = pipeline.get<ChannelHandler>(name)
      if (handler === null || handler === relay) continue
      if (this.portable.retires(handler)) pipeline.remove<ChannelHandler>(name)
    }
  }

  /**
   * The session behind a connection handlers see, or null
   * @param channel a connection on this shard
   */
  public hostOf(channel: Channel): Hosted | null {
    return this.hosts.get(channel) ?? null
  }

  /**
   * The connection of a client whose session lives elsewhere, or null
   * @param id the session's id on this shard
   * @param shard where the session lives
   */
  public clientOf(id: number, shard: number): Channel | null {
    const session = this.fronted.get(id)

    return session?.shard === shard ? session.channel : null
  }

  /**
   * Sends bytes to clients on one other shard
   * @param front the shard they're connected to
   * @param ids one session id or several
   * @param bytes whole frames
   */
  public down(
    front: number,
    ids: number | readonly number[],
    bytes: Uint8Array,
  ): void {
    if (typeof ids === 'number') {
      this.downs.hold(front, ids, bytes, 0, bytes.length)
      return
    }

    if (this.courier.sendBytes(front, 'share', Tunnel.shared(ids, bytes))) {
      return
    }

    this.lose(front, ids)
  }

  /**
   * Sends every waiting reply now
   */
  public settle(): void {
    this.downs.settle()
  }

  /**
   * Ends a session living here and tells its client's shard
   * @param guest the session
   */
  public sever(guest: Hosted): void {
    this.evict(guest, true)
  }

  /**
   * Ends a session living here if its client is gone, true once it has ended
   * @param channel the connection handlers see
   */
  public async vanished(channel: Channel): Promise<boolean> {
    const guest = this.hosts.get(channel)
    if (guest !== undefined) {
      const alive = await this.courier
        .ask<boolean>(guest.front, 'alive', guest.id)
        .catch((cause: unknown): boolean => {
          if (cause instanceof Error && cause.message === Courier.down) {
            return false
          }

          throw new Error('Client lookup failed', { cause })
        })
      if (alive) return false

      this.evict(guest, true)
    }

    await channel.closed
    return true
  }

  /**
   * Ends every session on both sides
   */
  public shutdown(): void {
    this.courier.unwatch(this.lost)

    for (const session of [...this.fronted.values()]) this.cut(session, true)
    for (const guest of [...this.hosts.values()]) this.evict(guest, true)
  }

  /**
   * Starts a session that moved here
   * @param opening what the client's shard sent
   * @param from the client's shard
   */
  private host(opening: Opening<S>, from: number): void {
    const setup = this.setup
    const known = this.guests.get(from)?.get(opening.id)
    if (known !== undefined) this.evict(known, false)

    if (setup === null) {
      this.courier.tell(from, 'end', opening.id)
      return
    }

    const transport = new TunnelTransport(opening.address, opening.port, {
      /**
       * Sends what bypassed the pipeline
       * @param bytes what the session wrote
       */
      wrote: (bytes: Uint8Array): void => {
        this.downs.hold(from, opening.id, bytes, 0, bytes.length)
      },
      /**
       * Ends the session with its connection
       */
      ended: (): void => {
        this.forget(guest)
        this.courier.tell(from, 'end', opening.id)
      },
    })
    const sink: OutletSink = (
      source: Uint8Array,
      start: number,
      size: number,
    ): void => {
      if (!transport.ended) {
        this.downs.hold(from, opening.id, source, start, size)
      }
    }
    const channel = new HostedChannel(transport, sink)
    const guest: Hosted = {
      front: from,
      id: opening.id,
      reach: opening.reach,
      channel,
      transport,
    }

    const guests = this.guests.get(from) ?? new Map<number, Hosted>()
    guests.set(opening.id, guest)
    this.guests.set(from, guests)
    this.hosts.set(channel, guest)
    channel.attributes.set<boolean>(Tunnel.hosted, true)
    this.courier.tell(from, 'opened', opening.id)

    channel
      .activate(async (fresh: Channel): Promise<void> => {
        await setup(fresh)
        fresh.pipeline.addFirst<TunnelOutlet>(
          this.courier.topic('outlet'),
          new TunnelOutlet(sink),
        )
        this.portable.adopt(fresh, opening.state)
      })
      .catch((err: unknown): void => {
        this.logger.warn({ err }, 'Session failed to start')
        this.evict(guest, true)
      })
    void channel.handleData(opening.bytes)
  }

  /**
   * Ends sessions whose bytes couldn't reach their client's shard
   * @param front the client's shard
   * @param ids the sessions there
   */
  private lose(front: number, ids: readonly number[]): void {
    const guests = this.guests.get(front)

    for (const id of ids) {
      const guest = guests?.get(id)
      if (guest !== undefined) this.evict(guest, true)
    }
  }

  /**
   * Passes a client's bytes to its session
   * @param id the session's id on this shard
   * @param source holds what arrived
   * @param start where it begins
   * @param size how many bytes arrived
   */
  private up(
    id: number,
    source: Uint8Array,
    start: number,
    size: number,
  ): void {
    const session = this.fronted.get(id)
    if (session !== undefined) {
      this.ups.hold(session.shard, id, source, start, size)
    }
  }

  /**
   * Hangs up on clients whose bytes couldn't reach their sessions
   * @param ids the clients here
   */
  private strand(ids: readonly number[]): void {
    for (const id of ids) {
      const session = this.fronted.get(id)
      if (session !== undefined) this.cut(session, true)
    }
  }

  /**
   * Bytes with the ids of every session they're for in front
   * @param ids the sessions' ids on the clients' shard
   * @param bytes whole frames
   */
  private static shared(ids: readonly number[], bytes: Uint8Array): Uint8Array {
    const head = Tunnel.ID * (ids.length + 1)
    const packed = new Uint8Array(head + bytes.length)
    Tunnel.put(packed, 0, ids.length)
    for (let index = 0; index < ids.length; index++) {
      Tunnel.put(packed, Tunnel.ID * (index + 1), ids[index] ?? 0)
    }

    packed.set(bytes, head)

    return packed
  }

  /**
   * Writes a 32 bit number
   * @param bytes where it goes
   * @param at where it starts
   * @param value the number
   */
  private static put(bytes: Uint8Array, at: number, value: number): void {
    bytes[at] = value >>> 24
    bytes[at + 1] = value >>> 16
    bytes[at + 2] = value >>> 8
    bytes[at + 3] = value
  }

  /**
   * Reads a 32 bit number
   * @param bytes where it is
   * @param at where it starts
   */
  private static idAt(bytes: Uint8Array, at: number): number {
    return (
      (((bytes[at] ?? 0) << 24) |
        ((bytes[at + 1] ?? 0) << 16) |
        ((bytes[at + 2] ?? 0) << 8) |
        (bytes[at + 3] ?? 0)) >>>
      0
    )
  }

  /**
   * Writes a shared broadcast to its clients here
   * @param packed the ids of the sessions, then whole frames
   */
  private hand(packed: Uint8Array): void {
    const count = Tunnel.idAt(packed, 0)
    const bytes = packed.subarray(Tunnel.ID * (count + 1))

    for (let index = 1; index <= count; index++) {
      const session = this.fronted.get(Tunnel.idAt(packed, Tunnel.ID * index))
      if (session === undefined) continue

      if (session.reach === 'socket') this.share(session.channel, bytes)
      else session.relay.deliver(bytes, 0, bytes.length)
    }
  }

  /**
   * Queues a broadcast on a client's socket as it is
   * @param channel the client's connection
   * @param bytes whole frames
   */
  private share(channel: Channel, bytes: Uint8Array): void {
    if (this.touched.size === 0) queueMicrotask(this.flusher)

    channel.writeEncodedSync(bytes)
    this.touched.add(channel)
  }

  /**
   * Tells a session its client's server is stopping
   * @param guest the session, if it's still here
   * @param deadline clock time the server gives up, in ms
   */
  private warn(guest: Hosted | undefined, deadline: number): void {
    if (guest === undefined) return

    const channel = guest.channel
    void channel.execute((): Promise<void> =>
      channel.pipeline.fireUserEventTriggered(new ShutdownEvent(deadline)),
    )
  }

  /**
   * Ends a client's side of a session
   * @param session the client
   * @param notify whether the session's shard needs telling
   */
  private cut(session: Fronted, notify: boolean): void {
    if (session.ended) return

    session.ended = true
    this.fronted.delete(session.id)
    if (notify) this.courier.tell(session.shard, 'close', session.id)

    void session.channel.close()
  }

  /**
   * Ends a session living here as if its socket closed
   * @param guest the session
   * @param notify whether the client's shard needs telling
   */
  private evict(guest: Hosted, notify: boolean): void {
    if (!this.forget(guest)) return

    guest.transport.cut()
    if (notify) this.courier.tell(guest.front, 'end', guest.id)

    void guest.channel.handleClose()
  }

  /**
   * Takes a session off the books, false if it was gone
   * @param guest the session
   */
  private forget(guest: Hosted): boolean {
    if (!this.hosts.delete(guest.channel)) return false

    const guests = this.guests.get(guest.front)
    guests?.delete(guest.id)
    if (guests?.size === 0) this.guests.delete(guest.front)

    return true
  }

  /**
   * Ends every session shared with a shard that dropped
   * @param shard the one that dropped
   */
  private abandon(shard: number): void {
    this.downs.drop(shard)
    this.ups.drop(shard)

    for (const session of [...this.fronted.values()]) {
      if (session.shard === shard) this.cut(session, false)
    }

    for (const guest of [...(this.guests.get(shard)?.values() ?? [])]) {
      this.evict(guest, false)
    }
  }
}
