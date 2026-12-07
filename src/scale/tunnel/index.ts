import {
  ByteBuf,
  Channel,
  ShutdownEvent,
  type ChannelSetup,
  type Logger,
} from '@netifyjs/netify'

import { Session } from '../../dispatch/session/index.ts'
import { Batch, type BatchVisitor } from '../batch/index.ts'
import { Courier } from '../courier/index.ts'
import { TunnelOutbound, type TunnelSink } from '../outbound/index.ts'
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
   * Where moved sessions log
   */
  readonly logger: Logger

  /**
   * Whether sessions here can move with their scope, off by default
   */
  readonly moving?: boolean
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
  shard: number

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
 * A session packed to move with its scope
 */
export type Traveller<S> = {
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
   * Where the client connected from
   */
  readonly address: string

  /**
   * Port the client connected from
   */
  readonly port: number

  /**
   * What the session knew
   */
  readonly state: S
}

/**
 * Client bytes held for a session that's moving, null for a closed client
 */
type Held = Uint8Array | null

/**
 * Work for a client that arrived from a shard it hasn't been pointed at yet
 */
type Stray = {
  /**
   * The shard it came from
   */
  readonly from: number

  /**
   * What to run once the client is pointed there
   */
  readonly replays: (() => void)[]
}

/**
 * Moves sessions to the shard that owns their state and keeps their sockets where they are
 * @class
 */
export class Tunnel<S = unknown> {
  /**
   * Bytes a session id takes in front of a payload
   */
  private static readonly ID: number = 4

  /**
   * Most items kept for a client from a shard it isn't pointed at yet
   */
  private static readonly strayLimit: number = 4096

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
   * Where moved sessions log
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
   * Client bytes held for frozen sessions
   */
  private readonly frozen: Map<Hosted, Held[]>

  /**
   * Local clients packed to move, by the id they'll have
   */
  private readonly homing: Map<Channel, number>

  /**
   * Sessions that moved on, by client shard and id, with where they went
   */
  private readonly forwards: Map<number, Map<number, number>>

  /**
   * Client bytes held for arriving sessions while the old shard finishes
   */
  private readonly settling: Map<Hosted, Held[]>

  /**
   * Work for clients from a shard they aren't pointed at yet, by id
   */
  private readonly strays: Map<number, Stray>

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
    this.frozen = new Map<Hosted, Held[]>()
    this.homing = new Map<Channel, number>()
    this.forwards = new Map<number, Map<number, number>>()
    this.settling = new Map<Hosted, Held[]>()
    this.strays = new Map<number, Stray>()
    this.last = 0
    this.lost = (shard: number): void => {
      this.abandon(shard)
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
    const moving = options.moving === true
    this.delivering = moving
      ? (
          id: number,
          bytes: Uint8Array,
          start: number,
          size: number,
          from: number,
        ): void => {
          const session = this.fronted.get(id)
          if (session === undefined) return
          if (session.shard === from) {
            session.relay.deliver(bytes, start, size)
            return
          }

          this.strayDelivery(session, from, bytes.slice(start, start + size))
        }
      : (id: number, bytes: Uint8Array, start: number, size: number): void => {
          this.fronted.get(id)?.relay.deliver(bytes, start, size)
        }
    this.arriving = moving
      ? (
          id: number,
          bytes: Uint8Array,
          start: number,
          size: number,
          from: number,
        ): void => {
          const guest = this.guests.get(from)?.get(id)
          if (guest === undefined) {
            if (this.forwards.size > 0) {
              this.pass(from, id, bytes.slice(start, start + size))
            }

            return
          }

          const copy = bytes.slice(start, start + size)
          if (this.hold(guest, copy)) return

          guest.channel.receiveBytes(copy)
        }
      : (
          id: number,
          bytes: Uint8Array,
          start: number,
          size: number,
          from: number,
        ): void => {
          const guest = this.guests.get(from)?.get(id)
          if (guest === undefined) return

          guest.channel.receiveBytes(bytes.slice(start, start + size))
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
        const id = data as number
        const guest = this.guests.get(from)?.get(id)
        if (guest === undefined) this.pass(from, id, null)
        else if (!this.hold(guest, null)) this.evict(guest, false)
      })
      .onBytes('down', (bytes: Uint8Array, from: number): void => {
        Batch.read(bytes, from, this.delivering)
      })
      .onBytes(
        'share',
        moving
          ? (bytes: Uint8Array, from: number): void => {
              this.handMoving(bytes, from)
            }
          : (bytes: Uint8Array): void => {
              this.hand(bytes)
            },
      )
      .on('end', (data: unknown, from: number): void => {
        const session = this.fronted.get(data as number)
        if (session === undefined) return
        if (session.shard === from) {
          this.cut(session, false)
          return
        }

        this.stray(session, from, (): void => {
          this.cut(session, false)
        })
      })
      .on('repoint', (data: unknown, from: number): void => {
        const [id, to] = data as readonly [number, number]
        this.repoint(id, to, from)
      })
      .on('repointed', (data: unknown, from: number): void => {
        this.repointed(from, data as number)
      })
      .onBytes('carry', (bytes: Uint8Array): void => {
        this.carried(bytes)
      })
      .on('settled', (data: unknown): void => {
        const [front, id] = data as readonly [number, number]
        this.settled(front, id)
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
   * Hands a client's session to another shard
   * @param channel the client's connection
   * @param shard where the session will live
   * @param bytes the first bytes the session reads there
   */
  public move(channel: Channel, shard: number, bytes: Uint8Array): void {
    const id = ++this.last
    const opening: Opening<S> = {
      id,
      address: channel.remoteAddress,
      port: channel.remotePort,
      reach: this.portable.reach(channel),
      state: this.portable.carry(channel),
      bytes,
    }

    if (!this.courier.send(shard, 'open', opening)) {
      void channel.close()
      return
    }

    this.relay(channel, id, shard)
  }

  /**
   * Puts a relay on a client's pipeline in place of the protocol's handlers
   * @param channel the client's connection
   * @param id the session's id on this shard
   * @param shard where the session lives
   */
  private relay(channel: Channel, id: number, shard: number): void {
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
        const target = this.fronted.get(id)?.shard ?? shard
        this.courier.tell(target, 'stop', stopping)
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
    this.fronted.set(id, { id, shard, channel, relay, reach, ended: false })

    const pipeline = channel.pipeline
    pipeline.addLast<TunnelRelay>(this.courier.topic('relay'), relay)
    for (const name of pipeline.names().reverse()) {
      const handler = pipeline.get(name)
      if (handler === null || handler === relay) continue
      if (this.portable.retires(handler)) pipeline.remove(name)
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
   * Runs work for a client whose session lives elsewhere, later if it's on its way there
   * @param id the session's id on this shard
   * @param shard where the work came from
   * @param use what to run with the client's connection
   */
  public withClient(
    id: number,
    shard: number,
    use: (channel: Channel) => void,
  ): void {
    const session = this.fronted.get(id)
    if (session === undefined) return
    if (session.shard === shard) {
      use(session.channel)
      return
    }

    this.stray(session, shard, (): void => {
      use(session.channel)
    })
  }

  /**
   * Freezes a session for a move and packs it, or null if it can't go
   * @param channel the connection handlers see
   */
  public freeze(channel: Channel): Traveller<S> | null {
    if (!channel.isActive) return null

    const guest = this.hosts.get(channel)
    const known = this.homing.get(channel)
    const front = guest?.front ?? this.courier.shard
    const id = guest?.id ?? known ?? ++this.last
    if (guest !== undefined && !this.frozen.has(guest)) {
      this.frozen.set(guest, [])
    }

    if (guest === undefined && known === undefined) {
      this.homing.set(channel, id)
      channel.pauseReads()
    }

    return {
      front,
      id,
      reach: guest?.reach ?? this.portable.reach(channel),
      address: channel.remoteAddress,
      port: channel.remotePort,
      state: this.portable.carry(channel),
    }
  }

  /**
   * Lets a frozen session carry on here
   * @param channel the connection handlers see
   */
  public thaw(channel: Channel): void {
    const guest = this.hosts.get(channel)
    if (guest === undefined) {
      if (this.homing.delete(channel)) channel.resumeReads()
      return
    }

    const held = this.frozen.get(guest) ?? []
    this.frozen.delete(guest)
    for (const item of held) {
      if (item === null) {
        this.evict(guest, false)
        return
      }

      channel.receiveBytes(item)
    }
  }

  /**
   * Starts sessions that moved here with their scope, in order
   * @param travellers the packed sessions
   */
  public admit(travellers: readonly Traveller<S>[]): Channel[] {
    if (this.setup === null) throw new Error('Setup is missing')

    return travellers.map((traveller: Traveller<S>): Channel => {
      const guest = this.shelter(traveller)
      this.settling.set(guest, [])
      return guest.channel
    })
  }

  /**
   * Takes back sessions admitted for a move that fell through
   * @param channels what admit gave
   */
  public dismiss(channels: readonly Channel[]): void {
    for (const channel of channels) {
      const guest = this.hosts.get(channel)
      if (guest === undefined || !this.forget(guest)) continue

      guest.transport.cut()
      guest.channel.ended()
    }
  }

  /**
   * Ends a session whose scope was thrown away
   * @param channel the connection handlers see
   */
  public expel(channel: Channel): void {
    const guest = this.hosts.get(channel)
    if (guest !== undefined) {
      this.evict(guest, true)
      return
    }

    this.homing.delete(channel)
    void channel.close()
  }

  /**
   * Sends a frozen session on to the shard that took its scope
   * @param channel the connection handlers see
   * @param to where it went
   */
  public handOver(channel: Channel, to: number): void {
    const guest = this.hosts.get(channel)
    if (guest === undefined) {
      this.rehome(channel, to)
      return
    }

    const held = this.frozen.get(guest) ?? []
    this.frozen.delete(guest)
    if (!this.forget(guest)) return

    guest.transport.cut()
    const forwards = this.forwards.get(guest.front) ?? new Map<number, number>()
    forwards.set(guest.id, to)
    this.forwards.set(guest.front, forwards)
    for (const item of held) this.pass(guest.front, guest.id, item)

    if (guest.front === this.courier.shard) {
      this.repoint(guest.id, to, this.courier.shard)
    } else {
      this.courier.tell(guest.front, 'repoint', [guest.id, to])
    }

    guest.channel.ended()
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
    const known = this.guests.get(from)?.get(opening.id)
    if (known !== undefined) this.evict(known, false)

    if (this.setup === null) {
      this.courier.tell(from, 'end', opening.id)
      return
    }

    const guest = this.shelter({
      front: from,
      id: opening.id,
      reach: opening.reach,
      address: opening.address,
      port: opening.port,
      state: opening.state,
    })
    this.courier.tell(from, 'opened', opening.id)
    guest.channel.receiveBytes(opening.bytes)
  }

  /**
   * Builds the connection for a session living here
   * @param traveller where its client is and what it knew
   */
  private shelter(traveller: Traveller<S>): Hosted {
    const { front, id } = traveller
    const known = this.guests.get(front)?.get(id)
    if (known !== undefined) this.evict(known, false)

    const sink: TunnelSink = (
      source: Uint8Array,
      start: number,
      size: number,
    ): void => {
      if (!transport.ended) this.downs.hold(front, id, source, start, size)
    }
    const transport = new TunnelTransport(
      traveller.address,
      traveller.port,
      sink,
      (): void => {
        if (this.forget(guest)) this.courier.tell(front, 'end', id)
      },
    )
    const channel = new Channel(transport, {
      /**
       * Where the session logs
       */
      logger: this.logger,
      /**
       * Hands frames to the client's shard without a socket buffer
       */
      outbound: TunnelOutbound.factory(sink),
    })
    const guest: Hosted = {
      front,
      id,
      reach: traveller.reach,
      channel,
      transport,
    }

    const guests = this.guests.get(front) ?? new Map<number, Hosted>()
    guests.set(id, guest)
    this.guests.set(front, guests)
    this.hosts.set(channel, guest)
    Session.of(channel).moved = true

    const setup = this.setup
    channel.activate((fresh: Channel): void => {
      setup?.(fresh)
      this.portable.adopt(fresh, traveller.state)
    })
    return guest
  }

  /**
   * Keeps client bytes for a session that's moving, true if kept
   * @param guest the session
   * @param item the bytes, or null for a closed client
   */
  private hold(guest: Hosted, item: Held): boolean {
    if (this.frozen.size === 0 && this.settling.size === 0) return false

    const held = this.frozen.get(guest) ?? this.settling.get(guest)
    if (held === undefined) return false

    held.push(item)
    return true
  }

  /**
   * Passes client bytes on for a session that moved, or drops them
   * @param front the client's shard
   * @param id the session's id there
   * @param item the bytes, or null for a closed client
   */
  private pass(front: number, id: number, item: Held): void {
    const to = this.forwards.get(front)?.get(id)
    if (to === undefined) return

    const body = item ?? new Uint8Array(0)
    const packed = new Uint8Array(7 + body.length)
    const view = new DataView(packed.buffer)
    view.setUint16(0, front)
    view.setUint32(2, id)
    packed[6] = item === null ? 1 : 0
    packed.set(body, 7)
    if (!this.courier.sendBytes(to, 'carry', packed)) {
      this.logger.warn({ front, id, to }, 'Moved session lost bytes')
    }
  }

  /**
   * Takes client bytes the old shard passed on
   * @param packed client shard, id, flag and bytes
   */
  private carried(packed: Uint8Array): void {
    if (packed.length < 7) return

    const view = new DataView(packed.buffer, packed.byteOffset, packed.length)
    const guest = this.guests.get(view.getUint16(0))?.get(view.getUint32(2))
    if (guest === undefined) return
    if (packed[6] === 1) {
      this.evict(guest, false)
      return
    }

    guest.channel.receiveBytes(packed.slice(7))
  }

  /**
   * Starts reading a moved session's own client bytes once the old shard is done
   * @param front the client's shard
   * @param id the session's id there
   */
  private settled(front: number, id: number): void {
    const guest = this.guests.get(front)?.get(id)
    if (guest === undefined) return

    const held = this.settling.get(guest) ?? []
    this.settling.delete(guest)
    for (const item of held) {
      if (item === null) {
        this.evict(guest, false)
        return
      }

      guest.channel.receiveBytes(item)
    }
  }

  /**
   * Points a client here at the shard its session moved to
   * @param id the session's id on this shard
   * @param to where the session went
   * @param from the shard it left
   */
  private repoint(id: number, to: number, from: number): void {
    const session = this.fronted.get(id)
    if (session?.shard === from) {
      session.shard = to
      this.ups.settle()
    }

    if (from === this.courier.shard) this.repointed(from, id)
    else this.courier.tell(from, 'repointed', id)

    const stray = this.strays.get(id)
    this.strays.delete(id)
    if (session === undefined || stray?.from !== to) return

    for (const replay of stray.replays) replay()
  }

  /**
   * Stops passing bytes on for a session whose client now talks to its new shard
   * @param front the client's shard
   * @param id the session's id there
   */
  private repointed(front: number, id: number): void {
    const forwards = this.forwards.get(front)
    const to = forwards?.get(id)
    if (forwards === undefined || to === undefined) return

    forwards.delete(id)
    if (forwards.size === 0) this.forwards.delete(front)
    if (to === this.courier.shard) this.settled(front, id)
    else this.courier.tell(to, 'settled', [front, id])
  }

  /**
   * Keeps work for a client from a shard it isn't pointed at yet
   * @param session the client
   * @param from the shard the work came from
   * @param replay the work
   */
  private stray(session: Fronted, from: number, replay: () => void): void {
    const known = this.strays.get(session.id)
    if (known?.from !== from) {
      this.strays.set(session.id, { from, replays: [replay] })
      return
    }

    if (known.replays.length >= Tunnel.strayLimit) {
      this.cut(session, true)
      return
    }

    known.replays.push(replay)
  }

  /**
   * Keeps bytes for a client from a shard it isn't pointed at yet
   * @param session the client
   * @param from the shard they came from
   * @param bytes a copy of them
   */
  private strayDelivery(
    session: Fronted,
    from: number,
    bytes: Uint8Array,
  ): void {
    this.stray(session, from, (): void => {
      session.relay.deliver(bytes, 0, bytes.length)
    })
  }

  /**
   * Keeps a broadcast for a client from a shard it isn't pointed at yet
   * @param session the client
   * @param from the shard it came from
   * @param bytes a copy of the frames
   */
  private strayShare(session: Fronted, from: number, bytes: Uint8Array): void {
    this.stray(session, from, (): void => {
      this.give(session, bytes)
    })
  }

  /**
   * Turns a local client of a moving scope into one whose session lives elsewhere
   * @param channel the client's connection
   * @param to where the session went
   */
  private rehome(channel: Channel, to: number): void {
    const id = this.homing.get(channel)
    if (id === undefined) return

    this.homing.delete(channel)
    if (!channel.isActive) {
      this.courier.tell(to, 'close', id)
      this.courier.tell(to, 'settled', [this.courier.shard, id])
      return
    }

    this.relay(channel, id, to)
    if (to === this.courier.shard) this.settled(this.courier.shard, id)
    else this.courier.tell(to, 'settled', [this.courier.shard, id])
    channel.resumeReads()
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
   * Writes a shared broadcast to its clients here, keeping any from a shard they left
   * @param packed the ids of the sessions, then whole frames
   * @param from the shard that sent it
   */
  private handMoving(packed: Uint8Array, from: number): void {
    const count = Tunnel.idAt(packed, 0)
    const bytes = packed.subarray(Tunnel.ID * (count + 1))

    for (let index = 1; index <= count; index++) {
      const session = this.fronted.get(Tunnel.idAt(packed, Tunnel.ID * index))
      if (session === undefined) continue
      if (session.shard !== from) {
        this.strayShare(session, from, bytes.slice())
        continue
      }

      if (session.reach === 'socket') this.share(session.channel, bytes)
      else session.relay.deliver(bytes, 0, bytes.length)
    }
  }

  /**
   * Hands a broadcast to one client
   * @param session the client
   * @param bytes whole frames
   */
  private give(session: Fronted, bytes: Uint8Array): void {
    if (session.reach === 'socket') this.share(session.channel, bytes)
    else session.relay.deliver(bytes, 0, bytes.length)
  }

  /**
   * Queues a broadcast on a client's socket as it is
   * @param channel the client's connection
   * @param bytes whole frames
   */
  private share(channel: Channel, bytes: Uint8Array): void {
    channel.send(ByteBuf.wrap(bytes))
  }

  /**
   * Tells a session its client's server is stopping
   * @param guest the session, if it's still here
   * @param deadline clock time the server gives up, in ms
   */
  private warn(guest: Hosted | undefined, deadline: number): void {
    if (guest === undefined) return

    guest.channel.pipeline.fireUserEventTriggered(new ShutdownEvent(deadline))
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
    this.strays.delete(session.id)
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

    guest.channel.ended()
  }

  /**
   * Takes a session off the books, false if it was gone
   * @param guest the session
   */
  private forget(guest: Hosted): boolean {
    if (!this.hosts.delete(guest.channel)) return false

    this.frozen.delete(guest)
    this.settling.delete(guest)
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
    this.forwards.delete(shard)
    for (const [front, forwards] of [...this.forwards]) {
      for (const [id, to] of [...forwards]) {
        if (to === shard) forwards.delete(id)
      }

      if (forwards.size === 0) this.forwards.delete(front)
    }

    for (const [id, stray] of [...this.strays]) {
      if (stray.from === shard) this.strays.delete(id)
    }

    for (const session of [...this.fronted.values()]) {
      if (session.shard === shard) this.cut(session, false)
    }

    for (const guest of [...(this.guests.get(shard)?.values() ?? [])]) {
      this.evict(guest, false)
    }
  }
}
