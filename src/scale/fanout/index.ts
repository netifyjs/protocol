import { ByteBuf, Channel, type Gateway } from '@netifyjs/netify'

import type { Courier } from '../courier/index.ts'
import type { Portable } from '../portable/index.ts'
import { SinkTransport } from '../sink/index.ts'
import type { Hosted, Tunnel } from '../tunnel/index.ts'

/**
 * What a fan-out is built from
 */
export type FanoutOptions<S> = {
  /**
   * Carries subscriptions between shards
   */
  readonly courier: Courier

  /**
   * Knows which sessions have their client elsewhere
   */
  readonly tunnel: Tunnel<S>

  /**
   * The protocol's side of a broadcast
   */
  readonly portable: Portable<S>

  /**
   * Publishes shared bytes to every shard, or null
   */
  readonly gateway: Gateway | null
}

/**
 * A session's place in the topics it joined
 */
type Listener = {
  /**
   * Its connection on this shard
   */
  readonly channel: Channel

  /**
   * Its place in the tunnel, or null
   */
  readonly guest: Hosted | null

  /**
   * Topics it joined
   */
  readonly joined: Set<string>

  /**
   * Topics it hears through the gateway
   */
  readonly live: Set<string>

  /**
   * Whether it gave up the gateway for good
   */
  apart: boolean
}

/**
 * One shard's clients on a topic
 */
type Front = {
  /**
   * Whether that shard's gateway listens to the topic yet
   */
  ready: boolean

  /**
   * Sessions hearing the topic through the gateway, by id
   */
  readonly live: Map<number, Listener>

  /**
   * Sessions waiting for the shard's gateway, by id
   */
  readonly waiting: Map<number, Listener>
}

/**
 * Who hears a topic through the gateway
 */
type Topic = {
  /**
   * Sessions on the gateway, here or elsewhere
   */
  count: number

  /**
   * Other shards with clients on the topic
   */
  readonly fronts: Map<number, Front>
}

/**
 * A session joining or leaving a topic on its client's shard
 */
type Marker = readonly [id: number, topic: string]

/**
 * Sends one broadcast to many sessions, wherever their clients are
 * @class
 */
export class Fanout<S = unknown> {
  /**
   * Milliseconds before another try at a topic the link dropped
   */
  private static readonly retryDelay: number = 100

  /**
   * Carries subscriptions between shards
   */
  private readonly courier: Courier

  /**
   * Knows which sessions have their client elsewhere
   */
  private readonly tunnel: Tunnel<S>

  /**
   * The protocol's side of a broadcast
   */
  private readonly portable: Portable<S>

  /**
   * Publishes shared bytes to every shard, or null
   */
  private readonly gateway: Gateway | null

  /**
   * Sessions that joined a topic, by connection
   */
  private readonly listeners: Map<Channel, Listener>

  /**
   * Topics with sessions on the gateway
   */
  private readonly topics: Map<string, Topic>

  /**
   * Keeps this shard's gateway listening for clients here
   */
  private readonly sink: Channel

  /**
   * Bound for the link's watcher list
   */
  private readonly lost: (shard: number) => void

  /**
   * @param options what the fan-out is built from
   */
  private constructor(options: FanoutOptions<S>) {
    this.courier = options.courier
    this.tunnel = options.tunnel
    this.portable = options.portable
    this.gateway = options.gateway
    this.listeners = new Map<Channel, Listener>()
    this.topics = new Map<string, Topic>()
    this.sink = new Channel(new SinkTransport())
    this.lost = (shard: number): void => {
      this.abandon(shard)
    }

    this.courier
      .on('prepare', (data: unknown, from: number): void => {
        this.prepare(data as string, from)
      })
      .on('ready', (data: unknown, from: number): void => {
        this.admit(data as string, from)
      })
      .on('release', (data: unknown): void => {
        this.gateway?.unsubscribe(this.sink, this.courier.topic(data as string))
      })
      .on('join', (data: unknown, from: number): void => {
        const [id, topic] = data as Marker
        const channel = this.tunnel.clientOf(id, from)
        if (channel === null) return

        this.gateway?.subscribe(channel, this.courier.topic(topic))
      })
      .on('leave', (data: unknown, from: number): void => {
        const [id, topic] = data as Marker
        const channel = this.tunnel.clientOf(id, from)
        if (channel === null) return

        this.gateway?.unsubscribe(channel, this.courier.topic(topic))
      })
    this.courier.watch(this.lost)
  }

  /**
   * A fan-out with nobody listening
   * @param options what the fan-out is built from
   */
  public static of<S>(options: FanoutOptions<S>): Fanout<S> {
    return new Fanout<S>(options)
  }

  /**
   * Puts a session on a topic
   * @param channel its connection on this shard
   * @param topic a room, a zone or a group
   */
  public join(channel: Channel, topic: string): void {
    const listener = this.listeners.get(channel) ?? this.watch(channel)
    if (listener.joined.has(topic)) return

    listener.joined.add(topic)
    this.attach(listener, topic)
  }

  /**
   * Takes a session off a topic
   * @param channel its connection on this shard
   * @param topic a room, a zone or a group
   */
  public leave(channel: Channel, topic: string): void {
    const listener = this.listeners.get(channel)
    if (listener?.joined.delete(topic) !== true) return

    this.detach(listener, topic)
  }

  /**
   * Takes a session off every topic
   * @param channel its connection on this shard
   */
  public forget(channel: Channel): void {
    const listener = this.listeners.get(channel)
    if (listener === undefined) return

    for (const topic of [...listener.joined]) {
      listener.joined.delete(topic)
      this.detach(listener, topic)
    }
  }

  /**
   * Whether broadcasts can go out through a gateway
   */
  public get gated(): boolean {
    return this.gateway !== null
  }

  /**
   * How many sessions hear a topic through the gateway
   * @param topic a room, a zone or a group
   */
  public sharing(topic: string): number {
    return this.topics.get(topic)?.count ?? 0
  }

  /**
   * Stops a session from sharing bytes with others
   * @param channel its connection on this shard
   */
  public separate(channel: Channel): void {
    const listener = this.listeners.get(channel) ?? this.watch(channel)
    listener.apart = true

    for (const topic of listener.joined) this.detach(listener, topic)
  }

  /**
   * Sends a packet to several sessions, encoded once where it can be
   * @param channels who gets it
   * @param packet what to send
   */
  public spread(channels: Iterable<Channel>, packet: unknown): void {
    const bytes = this.portable.encode(packet)
    if (bytes !== null && this.gateway === null) {
      this.deal(channels, packet, bytes)
      return
    }

    const shared: Channel[] = []

    for (const channel of channels) {
      if (bytes === null || this.own(channel)) channel.writeAndFlushSync(packet)
      else shared.push(channel)
    }

    if (bytes === null || shared.length === 0) return

    const topic = this.gateway === null ? null : this.cover(shared)
    if (topic === null) {
      this.hand(shared, bytes)
      return
    }

    this.tunnel.settle()
    this.gateway?.publish(this.courier.topic(topic), bytes)
    this.hand(
      shared.filter(
        (channel: Channel): boolean =>
          this.listeners.get(channel)?.live.has(topic) !== true,
      ),
      bytes,
    )
  }

  /**
   * Sends a packet to several sessions with no gateway to share through
   * @param channels who gets it
   * @param packet what to send
   * @param bytes the packet as one whole frame
   */
  private deal(
    channels: Iterable<Channel>,
    packet: unknown,
    bytes: Uint8Array,
  ): void {
    let away: Map<number, number[]> | null = null

    for (const channel of channels) {
      const guest = this.tunnel.hostOf(channel)
      const reach = this.portable.reach(channel)
      if (reach === 'packet' || guest?.reach === 'packet') {
        channel.writeAndFlushSync(packet)
        continue
      }

      if (guest === null) {
        if (reach === 'socket') channel.writeAndFlushEncodedSync(bytes)
        else channel.writeAndFlushSync(ByteBuf.wrap(bytes))

        continue
      }

      away ??= new Map<number, number[]>()
      const ids = away.get(guest.front)
      if (ids === undefined) away.set(guest.front, [guest.id])
      else ids.push(guest.id)
    }

    for (const [front, ids] of away ?? []) this.tunnel.down(front, ids, bytes)
  }

  /**
   * Stops listening to the link
   */
  public shutdown(): void {
    this.courier.unwatch(this.lost)
  }

  /**
   * Whether a session needs a packet encoded for it alone
   * @param channel its connection on this shard
   */
  private own(channel: Channel): boolean {
    return (
      this.tunnel.hostOf(channel)?.reach === 'packet' ||
      this.portable.reach(channel) === 'packet'
    )
  }

  /**
   * The gateway topic whose every listener is among some sessions, or null
   * @param channels who a broadcast is for
   */
  private cover(channels: readonly Channel[]): string | null {
    let best: string | null = null
    let most = 0

    for (const channel of channels) {
      const live = this.listeners.get(channel)?.live
      if (live === undefined || live.size === 0) continue

      for (const topic of live) {
        const heard = this.topics.get(topic)
        const count = heard?.count ?? 0
        if (count <= most || count > channels.length) continue
        if (heard === undefined || !this.settled(heard)) continue
        if (this.count(channels, topic) === count) {
          best = topic
          most = count
        }
      }

      break
    }

    return best
  }

  /**
   * Whether nothing is still waiting to leave for a topic's shards
   * @param heard who hears the topic
   */
  private settled(heard: Topic): boolean {
    for (const front of heard.fronts.keys()) {
      if (!this.courier.clear(front)) return false
    }

    return true
  }

  /**
   * How many of some sessions hear a topic through the gateway
   * @param channels who a broadcast is for
   * @param topic the topic
   */
  private count(channels: readonly Channel[], topic: string): number {
    let count = 0
    for (const channel of channels) {
      if (this.listeners.get(channel)?.live.has(topic) === true) count += 1
    }

    return count
  }

  /**
   * Whether a session can take raw bytes from the gateway
   * @param listener the session
   * @param guest its place in the tunnel, or null
   */
  private shares(listener: Listener, guest: Hosted | null): boolean {
    if (this.gateway === null || listener.apart) return false
    if (guest !== null && guest.reach !== 'socket') return false

    return this.portable.reach(listener.channel) === 'socket'
  }

  /**
   * Writes shared bytes to each session, one message per shard
   * @param channels who gets them
   * @param bytes one whole frame
   */
  private hand(channels: readonly Channel[], bytes: Uint8Array): void {
    const away = new Map<number, number[]>()

    for (const channel of channels) {
      const guest = this.tunnel.hostOf(channel)
      if (guest === null) {
        if (this.portable.reach(channel) === 'socket') {
          channel.writeAndFlushEncodedSync(bytes)
        } else {
          channel.writeAndFlushSync(ByteBuf.wrap(bytes))
        }

        continue
      }

      const ids = away.get(guest.front)
      if (ids === undefined) away.set(guest.front, [guest.id])
      else ids.push(guest.id)
    }

    for (const [front, ids] of away) this.tunnel.down(front, ids, bytes)
  }

  /**
   * Starts tracking a session
   * @param channel its connection on this shard
   */
  private watch(channel: Channel): Listener {
    const listener: Listener = {
      channel,
      guest: this.tunnel.hostOf(channel),
      joined: new Set<string>(),
      live: new Set<string>(),
      apart: false,
    }
    this.listeners.set(channel, listener)

    void channel.closed.then((): void => {
      this.listeners.delete(channel)
      for (const topic of listener.joined) this.detach(listener, topic)
    })
    return listener
  }

  /**
   * Puts a session on the gateway for a topic if it can share bytes
   * @param listener the session
   * @param topic what it joined
   */
  private attach(listener: Listener, topic: string): void {
    const gateway = this.gateway
    const guest = listener.guest
    if (gateway === null || !this.shares(listener, guest)) return

    const heard = this.topics.get(topic) ?? {
      count: 0,
      fronts: new Map<number, Front>(),
    }
    this.topics.set(topic, heard)

    if (guest === null) {
      gateway.subscribe(listener.channel, this.courier.topic(topic))
      listener.live.add(topic)
      heard.count += 1
      return
    }

    const front = heard.fronts.get(guest.front)
    if (front === undefined) {
      heard.fronts.set(guest.front, {
        ready: false,
        live: new Map<number, Listener>(),
        waiting: new Map<number, Listener>([[guest.id, listener]]),
      })
      this.courier.send(guest.front, 'prepare', topic)
      return
    }

    if (front.ready) this.go(heard, front, guest, listener, topic)
    else front.waiting.set(guest.id, listener)
  }

  /**
   * Switches a session to the gateway for a topic
   * @param heard who hears the topic
   * @param front its shard's clients on the topic
   * @param guest its place in the tunnel
   * @param listener the session
   * @param topic the topic
   */
  private go(
    heard: Topic,
    front: Front,
    guest: Hosted,
    listener: Listener,
    topic: string,
  ): void {
    const marker: Marker = [guest.id, topic]
    if (!this.courier.send(guest.front, 'join', marker)) {
      this.tunnel.sever(guest)
      return
    }

    front.live.set(guest.id, listener)
    listener.live.add(topic)
    heard.count += 1
  }

  /**
   * Takes a session off the gateway for a topic
   * @param listener the session
   * @param topic what it left
   */
  private detach(listener: Listener, topic: string): void {
    const heard = this.topics.get(topic)
    if (heard === undefined) return

    const guest = listener.guest
    const live = listener.live.delete(topic)
    if (live) heard.count -= 1

    if (guest === null) {
      if (live) {
        this.gateway?.unsubscribe(listener.channel, this.courier.topic(topic))
      }
    } else {
      this.part(heard, guest, live, topic)
    }

    if (heard.count === 0 && heard.fronts.size === 0) this.topics.delete(topic)
  }

  /**
   * Tells a session's shard it left a topic
   * @param heard who hears the topic
   * @param guest the session's place in the tunnel
   * @param live whether it was on the gateway
   * @param topic what it left
   */
  private part(
    heard: Topic,
    guest: Hosted,
    live: boolean,
    topic: string,
  ): void {
    const front = heard.fronts.get(guest.front)
    if (front === undefined) return

    front.waiting.delete(guest.id)
    front.live.delete(guest.id)

    const marker: Marker = [guest.id, topic]
    if (live && !this.courier.send(guest.front, 'leave', marker)) {
      this.tunnel.sever(guest)
    }

    if (front.live.size > 0 || front.waiting.size > 0) return

    heard.fronts.delete(guest.front)
    this.courier.tell(guest.front, 'release', topic)
  }

  /**
   * Makes this shard's gateway listen to a topic and says so
   * @param topic what a session elsewhere joined
   * @param from the shard that session lives on
   */
  private prepare(topic: string, from: number): void {
    const gateway = this.gateway
    if (gateway === null) return

    const name = this.courier.topic(topic)
    gateway.subscribe(this.sink, name)
    if (this.courier.everywhere()) {
      this.courier.send(from, 'ready', topic)
      return
    }

    gateway.unsubscribe(this.sink, name)
    const timer = setTimeout((): void => {
      this.prepare(topic, from)
    }, Fanout.retryDelay)
    timer.unref()
  }

  /**
   * Switches a shard's waiting sessions to the gateway
   * @param topic what its gateway listens to now
   * @param from the shard that's ready
   */
  private admit(topic: string, from: number): void {
    const heard = this.topics.get(topic)
    const front = heard?.fronts.get(from)
    if (heard === undefined || front === undefined) return

    front.ready = true
    for (const [id, listener] of [...front.waiting]) {
      front.waiting.delete(id)

      const guest = listener.guest
      if (guest !== null) this.go(heard, front, guest, listener, topic)
    }
  }

  /**
   * Forgets the gateway sessions of a shard that dropped
   * @param shard the one that dropped
   */
  private abandon(shard: number): void {
    for (const [topic, heard] of this.topics) {
      const front = heard.fronts.get(shard)
      if (front === undefined) continue

      for (const listener of front.live.values()) {
        listener.live.delete(topic)
        heard.count -= 1
      }

      heard.fronts.delete(shard)
    }
  }
}
