import {
  Ack,
  ControlPackets,
  Kept,
  type LaneMark,
} from '../../../control/index.ts'
import { LaneError } from '../error/index.ts'
import type { ResumeData, ResumeFrame, ResumeLog } from '../log/index.ts'
import type { ResumePort } from '../port/index.ts'

/**
 * Packets of one session, whichever connection they're on
 * @class
 */
export class ResumeFlow<
  P extends ResumePort = ResumePort,
  L extends ResumeLog = ResumeLog,
> {
  /**
   * What went out and came in
   */
  public readonly log: L

  /**
   * Latest connection, or null
   */
  private latest: P | null

  /**
   * Whether that connection is up
   */
  private attached: boolean

  /**
   * @param log what went through so far
   */
  public constructor(log: L) {
    this.log = log
    this.latest = null
    this.attached = false
  }

  /**
   * Whether a connection is up
   */
  public get isAttached(): boolean {
    return this.attached
  }

  /**
   * Latest connection
   */
  public get port(): P {
    if (this.latest === null) throw new Error('Session has no connection')

    return this.latest
  }

  /**
   * Throws if a connection can't carry built-in packets in order
   * @param port new connection
   */
  public static check(port: ResumePort): void {
    if (port.modeOf(port.control) !== 'counted') {
      throw new Error('Resume needs an ordered lane')
    }
  }

  /**
   * Starts using a connection
   * @param port new connection
   */
  public attach(port: P): void {
    ResumeFlow.check(port)

    this.latest = port
    this.attached = true
    this.log.join()
  }

  /**
   * Notes that the connection is gone
   */
  public detach(): void {
    if (!this.attached) return

    this.attached = false
    this.log.part()
  }

  /**
   * Sends and keeps a packet, false once one is lost for good
   * @param lane lane number
   * @param data encoded packet
   */
  public deliver(lane: number, data: ResumeData): boolean {
    const port = this.port
    const mode = port.modeOf(lane)
    const wired = mode === 'numbered' ? this.wrap(port, lane, data) : data

    if (this.attached && port.isOpen) port.transmit(lane, wired)
    if (mode === 'loose') return true

    const whole = this.log.record(lane, wired)
    if (this.attached && this.log.wantsAck) {
      this.log.ping()
      this.acknowledge(true)
    }

    return whole
  }

  /**
   * Sends a packet the log leaves alone
   * @param packet built-in packet
   */
  public speak(packet: object): void {
    if (!this.attached) return

    const port = this.port
    if (port.isOpen) port.transmit(port.control, port.encode(packet))
  }

  /**
   * Counts and unwraps a packet, or null if that's all there was to it
   * @param lane lane it came in on
   * @param message decoded packet
   */
  public receive(lane: number, message: object): object | null {
    if (message instanceof Kept) return this.unwrap(lane, message)

    if (message instanceof Ack) {
      this.log.acknowledge(message.marks)
      if (message.ping && this.log.answers()) this.acknowledge(false)

      return null
    }

    if (!ControlPackets.isLocal(message) && !this.skip(lane)) {
      throw new LaneError('Packet has no number')
    }

    return message
  }

  /**
   * Counts a packet nobody reads, false if it can't be told which one it was
   * @param lane lane it came in on
   */
  public skip(lane: number): boolean {
    const mode = this.port.modeOf(lane)
    if (mode === 'numbered') return false
    if (mode === 'loose') return true

    this.log.arrived(lane)
    if (this.log.owesAck) this.acknowledge(false)

    return true
  }

  /**
   * Packets the other end misses, oldest first
   * @param marks what the other end has
   */
  public missing(marks: readonly LaneMark[]): readonly ResumeFrame[] {
    this.log.acknowledge(marks)
    return this.log.missing(marks)
  }

  /**
   * Tells the other end what arrived
   * @param ping whether an answer is wanted
   */
  private acknowledge(ping: boolean): void {
    if (this.attached) this.speak(Ack.of({ ping, marks: this.log.marks() }))
  }

  /**
   * Puts a number on a packet
   * @param port latest connection
   * @param lane lane number
   * @param data encoded packet
   */
  private wrap(port: P, lane: number, data: ResumeData): ResumeData {
    if (typeof data === 'string') throw new Error('Lane needs bytes')

    return port.encode(Kept.of({ number: this.log.next(lane), body: data }))
  }

  /**
   * Takes a packet out of its numbered envelope, or null if it's a repeat
   * @param lane lane it came in on
   * @param envelope numbered packet
   */
  private unwrap(lane: number, envelope: Kept): object | null {
    const { port } = this
    if (port.modeOf(lane) !== 'numbered') {
      throw new LaneError('Lane has no numbers')
    }

    if (!this.log.take(lane, envelope.number)) return null
    if (this.log.owesAck) this.acknowledge(false)

    const packet = port.decode(envelope.body)
    if (ControlPackets.isLocal(packet)) {
      throw new LaneError('Packet belongs outside')
    }

    return packet
  }
}
