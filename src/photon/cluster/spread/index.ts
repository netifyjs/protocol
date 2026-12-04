import {
  AttributeKey,
  type Channel,
  type HandlerContext,
  OutboundHandlerAdapter,
} from '@netifyjs/netify'

import type { Fanout } from '../../../scale/fanout/index.ts'
import { PacketAdapter } from '../../balancing/packet/adapter/index.ts'
import type { Clock } from '../../game/clock/index.ts'
import { GamePeer } from '../../game/peer/index.ts'
import type { SessionSeed } from '../seed/index.ts'

/**
 * Sends the copies of a packet a room writes as one broadcast
 * @class
 */
export class Spreader {
  /**
   * Scope prefix of rooms
   */
  public static readonly SCOPE: string = 'room:'

  /**
   * Room whose topic a connection last joined
   */
  private static readonly room: AttributeKey<string> = new AttributeKey<string>(
    'photon:cluster:room',
  )

  /**
   * Sends broadcasts to sessions wherever their clients are
   */
  private readonly fanout: Fanout<SessionSeed>

  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * Connections waiting for the gathered packet
   */
  private readonly waiting: HandlerContext[]

  /**
   * Sends what's gathered
   */
  private readonly release: () => void

  /**
   * Packet being gathered, or null
   */
  private packet: PacketAdapter | null

  /**
   * Whether a release is on its way
   */
  private scheduled: boolean

  /**
   * Whether a broadcast is being written
   */
  private busy: boolean

  /**
   * @param fanout sends broadcasts to sessions wherever their clients are
   * @param clock tells the time
   */
  public constructor(fanout: Fanout<SessionSeed>, clock: Clock) {
    this.fanout = fanout
    this.clock = clock
    this.waiting = []
    this.packet = null
    this.scheduled = false
    this.busy = false
    this.release = (): void => {
      this.scheduled = false
      this.flush()
    }
  }

  /**
   * Keeps a session's broadcasts out of the Gateway
   * @param channel the session's connection
   */
  public separate(channel: Channel): void {
    this.fanout.separate(channel)
  }

  /**
   * Takes one write, true if it was kept for a broadcast
   * @param context the connection
   * @param message what's being written
   */
  public take(context: HandlerContext, message: unknown): boolean {
    if (this.busy) return false
    if (message !== this.packet) this.flush()
    if (!(message instanceof PacketAdapter)) return false

    this.packet = message
    this.waiting.push(context)
    if (this.scheduled) return true

    this.scheduled = true
    queueMicrotask(this.release)

    return true
  }

  /**
   * Sends what's gathered
   */
  public flush(): void {
    const packet = this.packet
    const waiting = this.waiting.splice(0)
    this.packet = null
    if (packet === null) return

    this.busy = true
    try {
      this.send(waiting, packet)
    } finally {
      this.busy = false
    }
  }

  /**
   * Writes a packet to one connection or broadcasts it to several
   * @param waiting connections the packet is for
   * @param packet what's being sent
   */
  private send(
    waiting: readonly HandlerContext[],
    packet: PacketAdapter,
  ): void {
    const only = waiting.length === 1 ? waiting[0] : undefined
    if (only !== undefined) {
      only.writeAndFlushSync(packet)
      return
    }

    const channels = waiting.map<Channel>(
      (context: HandlerContext): Channel => context.channel,
    )
    if (this.fanout.gated) this.retune(channels)

    this.fanout.spread(channels, packet)
  }

  /**
   * Keeps several connections on the topics of their rooms
   * @param channels the sessions' connections
   */
  private retune(channels: readonly Channel[]): void {
    const now = this.clock.now()
    for (const channel of channels) {
      this.tune(channel, now)
    }
  }

  /**
   * Keeps a connection on the topic of the room it's in
   * @param channel the session's connection
   * @param now clock time in ms
   */
  private tune(channel: Channel, now: number): void {
    const next = GamePeer.of(channel, now).room?.name ?? null
    const last = channel.attributes.get<string>(Spreader.room)
    if (next === last) return

    if (last !== null) {
      this.fanout.leave(channel, `${Spreader.SCOPE}${last}`)
    }

    if (next === null) {
      channel.attributes.delete<string>(Spreader.room)
      return
    }

    channel.attributes.set<string>(Spreader.room, next)
    this.fanout.join(channel, `${Spreader.SCOPE}${next}`)
  }
}

/**
 * Hands a session's writes to the spreader of its Game Server
 * @class
 */
export class SpreadHandler extends OutboundHandlerAdapter {
  /**
   * Pipeline name of the handler
   */
  public static readonly NAME: string = 'photon:cluster:spread'

  /**
   * Gathers the copies of one packet
   */
  private readonly spreader: Spreader

  /**
   * @param spreader gathers the copies of one packet
   */
  public constructor(spreader: Spreader) {
    super()

    this.spreader = spreader
  }

  /**
   * Passes a write on once everything gathered has gone
   * @param context the connection
   * @param message what's being written
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    this.spreader.flush()

    return context.write(message)
  }

  /**
   * Keeps a packet for a broadcast or passes the write on
   * @param context the connection
   * @param message what's being written
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (this.spreader.take(context, message)) return true

    context.writeSync(message)

    return true
  }
}
