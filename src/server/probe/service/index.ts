import * as control from '../../../control/index.ts'
import { TypeName } from '../../../describe/name/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import type {
  MiddlewareContext,
  PacketMiddleware,
} from '../../../dispatch/middleware/index.ts'
import type { Protocol } from '../../../protocol/base/index.ts'
import type { PacketWatcher } from '../../../protocol/watcher/index.ts'
import type { Session } from '../../../session/client/session/index.ts'
import type { PlayerNamer } from '../../../sync/probe/world/index.ts'
import { ValueText } from '../../../sync/probe/value/index.ts'
import type { ProbedPacket } from '../report/index.ts'
import { PacketTally } from '../tally/index.ts'

/**
 * Counts what goes in and out of a server
 * @class
 */
export class ServerProbe<U = unknown> implements PacketWatcher {
  /**
   * Classes the library uses for itself
   */
  private static readonly builtIn: ReadonlySet<unknown> = new Set<unknown>(
    Object.values(control),
  )

  /**
   * Protocol it listens to
   */
  private readonly protocol: Protocol

  /**
   * Dispatcher it listens to
   */
  private readonly dispatcher: PacketDispatcher<U>

  /**
   * Names the players
   */
  private readonly namer: PlayerNamer

  /**
   * Runs around every handler
   */
  private readonly middleware: PacketMiddleware<U>

  /**
   * Counts by packet class for what comes in
   */
  private readonly received: Map<unknown, PacketTally>

  /**
   * Counts by packet class for what goes out
   */
  private readonly delivered: Map<unknown, PacketTally>

  /**
   * Player it's narrowed down to, or null
   */
  private picked: Session | null

  /**
   * Moment of the last report
   */
  private since: number

  /**
   * @param protocol protocol to listen to
   * @param dispatcher dispatcher to listen to
   * @param namer names the players
   */
  public constructor(
    protocol: Protocol,
    dispatcher: PacketDispatcher<U>,
    namer: PlayerNamer,
  ) {
    this.protocol = protocol
    this.dispatcher = dispatcher
    this.namer = namer
    this.received = new Map<unknown, PacketTally>()
    this.delivered = new Map<unknown, PacketTally>()
    this.picked = null
    this.since = performance.now()
    this.middleware = (
      context: MiddlewareContext<U>,
      next: () => void | Promise<void>,
    ): void | Promise<void> => this.handle(context, next)

    protocol.watch(this)
    dispatcher.use(this.middleware)
  }

  /**
   * Stops counting
   */
  public end(): void {
    this.protocol.unwatch(this)
    this.dispatcher.unuse(this.middleware)
    this.pick(null)
    this.received.clear()
    this.delivered.clear()
  }

  /**
   * Narrows it down to one player
   * @param session the player, or null
   */
  public pick(session: Session | null): void {
    if (session === this.picked) return

    this.picked = session
    this.received.clear()
    this.delivered.clear()
  }

  /**
   * Counts since the last time, most bytes first
   * @param open name of a class to see up close, or null
   */
  public packets(open: string | null = null): ProbedPacket[] {
    const now = performance.now()
    const scale = 1000 / Math.max(1, now - this.since)
    this.since = now

    return [this.received, this.delivered]
      .flatMap((tallies: Map<unknown, PacketTally>): ProbedPacket[] =>
        [...tallies].map(
          ([type, tally]: [unknown, PacketTally]): ProbedPacket =>
            tally.take(scale, ServerProbe.nameOf(type) === open),
        ),
      )
      .sort(
        (left: ProbedPacket, right: ProbedPacket): number =>
          right.bytes - left.bytes,
      )
  }

  /**
   * Takes note of a packet on its way out
   * @param packet what was sent, or null
   * @param bytes the packet already encoded, or null
   * @param count how many sessions got it
   * @param includes whether a session is among them
   */
  public sent(
    packet: unknown,
    bytes: Uint8Array | null,
    count: number,
    includes: (session: Session) => boolean,
  ): void {
    const { picked } = this
    if (count === 0 || (picked !== null && !includes(picked))) return

    const type =
      typeof packet === 'object' && packet !== null
        ? packet.constructor
        : bytes === null
          ? null
          : this.protocol.packetType(bytes)
    const tally = ServerProbe.tallyOf(this.delivered, type, 'out')
    tally.add(picked === null ? count : 1)
    if (!tally.isCurious) return

    const who =
      picked === null
        ? `${String(count)} ${count === 1 ? 'connection' : 'connections'}`
        : this.nameSession(picked)
    this.look(tally, packet, bytes, who)
  }

  /**
   * Takes note of a packet that came in and times its handler
   * @param context the packet and who sent it
   * @param next runs the handler
   */
  private handle(
    context: MiddlewareContext<U>,
    next: () => void | Promise<void>,
  ): void | Promise<void> {
    const { packet, session } = context
    if (this.picked !== null && this.picked !== session) return next()

    const tally = ServerProbe.tallyOf(this.received, packet.constructor, 'in')
    tally.add(1)
    if (tally.isCurious) {
      this.look(tally, packet, null, this.nameSession(session))
    }

    const start = performance.now()
    try {
      const running = next()
      tally.held(performance.now() - start)
      if (running instanceof Promise) return this.settle(tally, running, start)
    } catch (error) {
      tally.failed(error)
      throw error
    }

    tally.finished(performance.now() - start)
  }

  /**
   * Times a handler that's still running
   * @param tally counts of its packet class
   * @param running settles once it's done
   * @param start when it began
   */
  private async settle(
    tally: PacketTally,
    running: Promise<void>,
    start: number,
  ): Promise<void> {
    try {
      await running
    } catch (error) {
      tally.failed(error)
      throw error
    }

    tally.finished(performance.now() - start)
  }

  /**
   * Reads a packet up close
   * @param tally counts of its class
   * @param packet the packet, or null
   * @param bytes the packet already encoded, or null
   * @param who who sent it or got it
   */
  private look(
    tally: PacketTally,
    packet: unknown,
    bytes: Uint8Array | null,
    who: string,
  ): void {
    tally.keep({
      at: Date.now(),
      who,
      bytes: bytes?.length ?? this.lengthOf(packet),
      fields:
        typeof packet === 'object' && packet !== null
          ? Object.entries(packet).map(
              ([name, value]: [string, unknown]): [string, string] => [
                name,
                ValueText.of(value),
              ],
            )
          : [],
    })
  }

  /**
   * Length a packet has on the wire, or null
   * @param packet the packet
   */
  private lengthOf(packet: unknown): number | null {
    try {
      return this.protocol.encode(packet)?.length ?? null
    } catch {
      return null
    }
  }

  /**
   * What to call a player
   * @param session the player
   */
  private nameSession(session: Session): string {
    return this.namer(session) ?? 'someone'
  }

  /**
   * Counts for a packet class
   * @param tallies counts by class
   * @param type the class
   * @param direction which way its packets go
   */
  private static tallyOf(
    tallies: Map<unknown, PacketTally>,
    type: unknown,
    direction: 'in' | 'out',
  ): PacketTally {
    const known = tallies.get(type)
    if (known !== undefined) return known

    const tally = new PacketTally(
      ServerProbe.nameOf(type),
      ServerProbe.builtIn.has(type),
      direction,
    )
    tallies.set(type, tally)
    return tally
  }

  /**
   * Name of a packet class
   * @param type the class
   */
  private static nameOf(type: unknown): string {
    return TypeName.of(type as SchemaType<unknown>)
  }
}
