import { SendQueueFullError } from '@netifyjs/netify'

import {
  Ack,
  ControlPackets,
  Leave,
  Resumed,
  type LaneMark,
} from '../../../control/index.ts'
import type { Session } from '../../client/index.ts'
import type { SessionLink } from '../../client/link/index.ts'
import { ResumeFlow } from '../flow/index.ts'
import { SessionRecord } from '../record/session/index.ts'
import { SavedLog } from '../saved/index.ts'
import type { ResumeSeat } from '../seat/index.ts'
import type { SharedPayload } from '../shared/index.ts'
import type { ResumeTerms } from '../terms/index.ts'
import { ByteCopy } from '../../../format/bytes/copy/index.ts'

/**
 * Carries a session from one connection to the next
 * @class
 */
export class ResumeCarrier implements SessionLink {
  /**
   * What the client comes back with
   */
  public readonly token: string

  /**
   * Session being carried
   */
  public readonly session: Session

  /**
   * Its packets both ways
   */
  private readonly flow: ResumeFlow<ResumeSeat, SavedLog>

  /**
   * Where every resumable session is kept
   */
  private readonly terms: ResumeTerms

  /**
   * Handlers holding up reads
   */
  private pauses: number

  /**
   * Whether the client said goodbye
   */
  private leaving: boolean

  /**
   * Whether it stopped taking packets
   */
  private halted: boolean

  /**
   * Raises an event for the session, or null
   */
  private teller: ((event: object) => void) | null

  /**
   * Whether the session is over
   */
  private over: boolean

  /**
   * Ends the dropped session, or null
   */
  private ending: (() => void) | null

  /**
   * @param token what the client comes back with
   * @param session session being carried
   * @param terms where every resumable session is kept
   */
  public constructor(token: string, session: Session, terms: ResumeTerms) {
    this.token = token
    this.session = session
    this.flow = new ResumeFlow<ResumeSeat, SavedLog>(new SavedLog(terms.limits))
    this.terms = terms
    this.pauses = 0
    this.leaving = false
    this.halted = false
    this.teller = null
    this.over = false
    this.ending = null
  }

  /**
   * Whether a connection is up
   */
  public get isAttached(): boolean {
    return this.flow.isAttached
  }

  /**
   * Whether the session can outlive its connection
   */
  public get canWait(): boolean {
    return !this.over && !this.leaving && !this.terms.isClosed
  }

  /**
   * Most packets one replay can bring
   */
  public get room(): number {
    return this.terms.limits.maxPackets
  }

  /**
   * Connection the session sits on
   */
  public get seat(): ResumeSeat {
    return this.flow.port
  }

  /**
   * What arrived so far
   */
  public marks(): LaneMark[] {
    return this.flow.log.marks()
  }

  /**
   * Whether the session can go on over a connection
   * @param seat new connection
   * @param marks what the client has already
   */
  public fits(seat: ResumeSeat, marks: readonly LaneMark[]): boolean {
    return (
      this.canWait &&
      seat.framing === this.seat.framing &&
      this.flow.log.covers(marks)
    )
  }

  /**
   * Starts using a connection
   * @param seat new connection
   */
  public attach(seat: ResumeSeat): void {
    this.terms.unpark(this)
    this.ending = null
    this.flow.attach(seat)

    for (let count = 0; count < this.pauses; count++) seat.pause()
  }

  /**
   * Notes that the connection is gone
   */
  public detach(): void {
    this.flow.detach()
  }

  /**
   * Waits for the player to come back
   * @param ending ends the session
   */
  public park(ending: () => void): void {
    this.ending = ending
    this.terms.park(this)
  }

  /**
   * Whether a handler is still running for it
   */
  public get isBusy(): boolean {
    return this.pauses > 0 || this.session.internals.isBusy
  }

  /**
   * Whether it can move to another server right now
   */
  public get canSuspend(): boolean {
    return this.canWait && !this.isBusy
  }

  /**
   * Sets who hears about the session
   * @param teller raises an event for it
   */
  public report(teller: (event: object) => void): void {
    this.teller = teller
  }

  /**
   * Raises an event for the session
   * @param event what happened
   */
  public tell(event: object): void {
    this.teller?.(event)
  }

  /**
   * Stops taking packets, which the client then sends to the next server
   */
  public halt(): void {
    this.halted = true
    this.session.internals.abortPending('Server is stopping')
  }

  /**
   * Writes the session down for the next server
   * @param data what the app kept, as JSON
   */
  public save(data: string): SessionRecord {
    const { session, flow, seat } = this
    const { turn, viewCount, lastCall } = session.internals
    return SessionRecord.of({
      framing: seat.framing,
      version: session.version,
      features: session.internals.agreements,
      turn,
      views: viewCount,
      call: lastCall,
      data,
      lanes: flow.log.laneRecords(),
      frames: flow.log.frameRecords(),
    })
  }

  /**
   * Whether a session from an earlier server fits this connection
   * @param record the session
   * @param seat the new connection
   * @param marks how far the client got
   */
  public loads(
    record: SessionRecord,
    seat: ResumeSeat,
    marks: readonly LaneMark[],
  ): boolean {
    if (
      record.framing !== seat.framing ||
      !this.session.internals.matches(record.version, record.features)
    ) {
      return false
    }

    this.flow.log.load(record)
    if (this.flow.log.covers(marks)) return true

    this.flow.log.clear()
    return false
  }

  /**
   * Lets go of a session that's on its way to the next server
   */
  public depart(): void {
    this.over = true
    this.ending = null
    this.terms.forget(this)
    this.flow.detach()
    this.flow.log.clear()
    this.session.internals.markClosed()
    this.session.internals.end()
  }

  /**
   * Gives up on a dropped session
   */
  public expire(): void {
    const { ending } = this
    this.end()
    ending?.()
  }

  /**
   * Makes sure the session won't come back
   */
  public end(): void {
    if (this.over) return

    this.flow.speak(Resumed.of({ token: '', known: false, marks: [] }))
    this.over = true
    this.ending = null
    this.terms.forget(this)
    this.flow.log.clear()
  }

  /**
   * Stops reads for a running handler
   */
  public pause(): void {
    this.pauses += 1
    if (this.flow.isAttached) this.seat.pause()
  }

  /**
   * Lets reads go on after a handler
   */
  public resume(): void {
    this.pauses -= 1
    if (this.flow.isAttached) this.seat.resume()
  }

  /**
   * Sends a packet and keeps it for later
   * @param _session session it belongs to
   * @param packet packet to send, or null
   * @param bytes the packet already encoded, or null
   */
  public deliver(
    _session: Session,
    packet: unknown,
    bytes: Uint8Array | null,
  ): void {
    if (this.over) return

    if (
      typeof packet === 'object' &&
      packet !== null &&
      ControlPackets.isLocal(packet)
    ) {
      this.flow.speak(packet)
      return
    }

    const { seat } = this
    const encoded = bytes === null ? null : ResumeCarrier.own(bytes)
    const data = seat.pack(packet, encoded)
    const whole = this.flow.deliver(seat.laneOf(packet, encoded ?? data), data)
    if (!whole) this.lose()
  }

  /**
   * Sends a packet on a lane of its own
   * @param lane lane number
   * @param packet packet to send
   */
  public deliverTo(lane: number, packet: object): void {
    if (this.over) return
    if (!this.flow.deliver(lane, this.seat.pack(packet, null))) this.lose()
  }

  /**
   * Sends a packet many sessions get, false if there's no room
   * @param payload packet encoded once for everyone
   */
  public deliverShared(payload: SharedPayload): boolean {
    if (this.over) return false

    const { seat } = this
    const lane = seat.laneOf(payload.packet, payload.bytes)
    try {
      if (!this.flow.deliver(lane, seat.share(payload))) this.lose()
    } catch (error) {
      if (!(error instanceof SendQueueFullError)) throw error

      void this.session.close()
      return false
    }

    return true
  }

  /**
   * Sends a packet the log leaves alone
   * @param packet built-in packet
   */
  public speak(packet: object): void {
    this.flow.speak(packet)
  }

  /**
   * Sends what the client missed
   * @param marks what the client has already
   */
  public replay(marks: readonly LaneMark[]): void {
    const missing = this.flow.missing(marks)
    this.seat.transmitMany(
      missing.map((frame): number => frame.lane),
      missing.map((frame) => frame.data),
    )
  }

  /**
   * Counts and unwraps a packet, or null if that's all there was to it
   * @param lane lane it came in on
   * @param message decoded packet
   */
  public receive(lane: number, message: object): object | null {
    if (this.halted && !ResumeCarrier.hears(message)) return null

    const packet = this.flow.receive(lane, message)
    if (!(packet instanceof Leave)) return packet

    this.leaving = true
    return null
  }

  /**
   * Counts a packet nobody could read
   * @param lane lane it came in on
   */
  public skip(lane: number): boolean {
    return this.halted || this.flow.skip(lane)
  }

  /**
   * Whether a packet still counts on a server that's stopping
   * @param message the packet
   */
  private static hears(message: object): boolean {
    return message instanceof Ack || message instanceof Leave
  }

  /**
   * Copies bytes that sit in someone else's buffer
   * @param bytes encoded packet
   */
  public static own(bytes: Uint8Array): Uint8Array {
    return bytes.length === bytes.buffer.byteLength ? bytes : ByteCopy.of(bytes)
  }

  /**
   * Ends a session that lost a packet for good
   */
  private lose(): void {
    const { ending } = this
    this.end()
    if (ending !== null) queueMicrotask(ending)
  }
}
