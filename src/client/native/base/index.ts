import { ByteBuf, EncoderError } from '@netifyjs/netify'

import { DatagramCodec, type Protocol } from '../../../protocol/index.ts'
import type { Session } from '../../../session/client/index.ts'
import type { ResumeData } from '../../../session/resume/log/index.ts'
import type { LaneMode } from '../../../session/resume/mode/index.ts'
import type { ClientLink, LinkEvents } from '../../link/index.ts'
import type { LinkSink } from '../sink/index.ts'

/**
 * What every link on Bun and Node has in common
 * @class
 */
export abstract class NativeLinkBase implements ClientLink, LinkSink {
  /**
   * Close code of a connection that broke
   */
  protected static readonly broken: number = 1006

  /**
   * Close code of a connection that ended normally
   */
  protected static readonly ended: number = 1005

  /**
   * Turns packets into bytes
   */
  protected readonly protocol: Protocol

  /**
   * Where to report
   */
  private readonly events: LinkEvents

  /**
   * Gives up on a slow connect, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * Whether packets can go out
   */
  private open: boolean

  /**
   * Whether the end was reported or nobody cares any more
   */
  private done: boolean

  /**
   * Whether something went wrong on the way
   */
  private faulty: boolean

  /**
   * @param protocol turns packets into bytes
   * @param events where to report
   * @param timeout milliseconds the connection may take to open
   */
  protected constructor(
    protocol: Protocol,
    events: LinkEvents,
    timeout: number,
  ) {
    this.protocol = protocol
    this.events = events
    this.open = false
    this.done = false
    this.faulty = false
    this.timer = setTimeout((): void => {
      this.fail(new Error('Connection timed out'))
    }, timeout)
  }

  /**
   * Whether nobody cares about it any more
   */
  protected get isDone(): boolean {
    return this.done
  }

  /**
   * Whether packets can go out
   */
  public get isOpen(): boolean {
    return this.open
  }

  /**
   * Encodes a packet and sends it
   * @param packet outbound packet
   */
  public send(packet: object): void {
    if (!this.open) throw new Error('Connection is not open')

    this.transmit(this.laneOf(packet), this.encode(packet))
  }

  /**
   * Lane for built-in packets
   */
  public abstract readonly control: number

  /**
   * Lane that never waits for a lost packet, or null
   */
  public abstract readonly loose: number | null

  /**
   * How packets on a lane are kept track of
   * @param lane lane number
   */
  public abstract modeOf(lane: number): LaneMode

  /**
   * Lane a packet goes out on
   * @param packet outbound packet
   */
  public abstract laneOf(packet: object): number

  /**
   * Sends encoded bytes
   * @param lane lane number
   * @param data encoded packet
   */
  public abstract transmit(lane: number, data: ResumeData): void

  /**
   * Turns a packet into bytes
   * @param packet outbound packet
   */
  public encode(packet: object): Uint8Array {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return bytes
  }

  /**
   * Reads one packet
   * @param bytes encoded packet
   */
  public decode(bytes: Uint8Array): object {
    return DatagramCodec.packet(this.protocol, ByteBuf.wrap(bytes))
  }

  /**
   * Marks the handshake as done
   * @param version what both ends speak
   * @param features extras both ends support
   */
  public abstract settle(version: number, features: readonly string[]): void

  /**
   * Starts closing
   * @param code WebSocket close code
   * @param reason text for the server
   */
  public close(code?: number, reason?: string): void {
    this.open = false
    this.hangUp(code ?? null, reason ?? '')
  }

  /**
   * Closes without reporting anything back
   * @param code WebSocket close code
   * @param reason text for the server
   */
  public abandon(code?: number, reason?: string): void {
    this.finish()
    this.close(code, reason)
  }

  /**
   * Lets packets through
   * @param session session on the other end, or null
   */
  public opened(session: Session | null): void {
    if (this.done || this.open) return

    this.stopTimer()
    this.attach(session)
    this.open = true
    this.events.opened(this)
  }

  /**
   * Passes a packet on
   * @param packet decoded packet
   * @param lane lane it came in on
   */
  public received(packet: object, lane: number): void {
    if (!this.done) this.events.received(this, packet, lane)
  }

  /**
   * Passes unreadable input on
   * @param error what was wrong with it
   * @param lane lane it came in on
   */
  public garbled(error: Error, lane: number): void {
    if (!this.done) this.events.garbled(this, error, lane)
  }

  /**
   * Passes on that a bad packet was left out
   * @param lane lane it came in on
   */
  public skipped(lane: number): void {
    if (!this.done) this.events.skipped(this, lane)
  }

  /**
   * Passes trouble on
   * @param error what went wrong
   */
  public failed(error: Error): void {
    this.faulty = true
    if (!this.done) this.events.failed(this, error)
  }

  /**
   * Reports the end once
   */
  public closed(): void {
    if (this.done) return

    this.finish()
    this.events.closed(this, this.closeCode(this.faulty), this.closeReason())
  }

  /**
   * Reports a connection that never opened
   * @param error what went wrong
   */
  protected fail(error: Error): void {
    if (this.done) return

    this.failed(error)
    this.drop()
    this.closed()
  }

  /**
   * Remembers the session on the other end
   * @param session session on the other end, or null
   */
  protected abstract attach(session: Session | null): void

  /**
   * Says goodbye and closes
   * @param code WebSocket close code, or null
   * @param reason text for the server
   */
  protected abstract hangUp(code: number | null, reason: string): void

  /**
   * Closes right away
   */
  protected abstract drop(): void

  /**
   * Close code to report
   * @param faulty whether something went wrong on the way
   */
  protected closeCode(faulty: boolean): number {
    return faulty ? NativeLinkBase.broken : NativeLinkBase.ended
  }

  /**
   * Close reason to report
   */
  protected closeReason(): string {
    return ''
  }

  /**
   * Stops reporting
   */
  private finish(): void {
    this.done = true
    this.open = false
    this.stopTimer()
  }

  /**
   * Calls off the connect timeout
   */
  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
