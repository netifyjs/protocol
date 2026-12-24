import {
  ReliableBootstrap,
  type DatagramChannel,
  type ReliablePeer,
} from '@netifyjs/netify'

import type { ReliableCodec } from '../../../protocol/index.ts'
import type { Session } from '../../../session/client/index.ts'
import { LaneModes } from '../../../session/resume/lanes/index.ts'
import type { ResumeData } from '../../../session/resume/log/index.ts'
import type { LaneMode } from '../../../session/resume/mode/index.ts'
import type { LinkEvents } from '../../link/index.ts'
import { NativeLinkBase } from '../base/index.ts'
import type { NativeClientOptions } from '../options/index.ts'
import { LinkReader } from '../reader/index.ts'

/**
 * Client link over reliable UDP
 * @class
 */
export class ReliableLink extends NativeLinkBase {
  /**
   * Codec on this connection
   */
  private readonly codec: ReliableCodec

  /**
   * Socket underneath, or null
   */
  private channel: DatagramChannel | null

  /**
   * Server on the other end, or null
   */
  private peer: ReliablePeer | null

  /**
   * Session on the other end, or null
   */
  private session: Session | null

  /**
   * @param target server address
   * @param options settings from the caller
   * @param events where to report
   * @param timeout milliseconds the connection may take to open
   */
  public constructor(
    target: URL,
    options: NativeClientOptions,
    events: LinkEvents,
    timeout: number,
  ) {
    super(options.protocol, events, timeout)

    this.codec = options.protocol.reliable(options.lanes)
    this.channel = null
    this.peer = null
    this.session = null

    void this.connect(target, options)
  }

  /**
   * Lets the codec report broken packets again
   * @param version what both ends speak
   * @param features extras both ends support
   */
  public settle(version: number, features: readonly string[]): void {
    this.session?.internals.agree(version, features)
  }

  /**
   * Reports the end and frees the socket
   */
  public override closed(): void {
    super.closed()
    this.drop()
  }

  /**
   * Whether packets can go out
   */
  public override get isOpen(): boolean {
    const { peer } = this
    return super.isOpen && peer?.state === 'connected' && !peer.closing
  }

  /**
   * Lane for built-in packets
   */
  public get control(): number {
    const { peer } = this
    const preferred = this.codec.defaultLane
    return peer === null ? preferred : LaneModes.control(peer, preferred)
  }

  /**
   * Lane that never waits for a lost packet, or null
   */
  public get loose(): number | null {
    return this.peer === null ? null : LaneModes.loose(this.peer)
  }

  /**
   * How packets on a lane are kept track of
   * @param lane lane number
   */
  public modeOf(lane: number): LaneMode {
    return this.peer === null ? 'loose' : LaneModes.of(this.peer, lane)
  }

  /**
   * Lane a packet goes out on
   * @param packet outbound packet
   */
  public laneOf(packet: object): number {
    return this.codec.laneOf(packet)
  }

  /**
   * Sends encoded bytes
   * @param lane lane number
   * @param data encoded packet
   */
  public transmit(lane: number, data: ResumeData): void {
    this.peer?.send(lane, data)
  }

  /**
   * Remembers who answered
   * @param session session on the other end, or null
   */
  protected attach(session: Session | null): void {
    this.peer = session?.peer ?? null
    this.session = session
  }

  /**
   * Sends what's left and closes
   */
  protected hangUp(): void {
    if (this.peer === null) this.drop()
    else this.peer.finish()
  }

  /**
   * Closes right away
   */
  protected drop(): void {
    void this.channel?.close()
  }

  /**
   * Close code to report
   * @param faulty whether something went wrong on the way
   */
  protected override closeCode(faulty: boolean): number {
    return super.closeCode(faulty || this.peer?.failed === true)
  }

  /**
   * Opens the connection
   * @param target server address
   * @param options settings from the caller
   */
  private async connect(
    target: URL,
    options: NativeClientOptions,
  ): Promise<void> {
    try {
      await new ReliableBootstrap()
        .options(options.reliable ?? {})
        .handler((channel: DatagramChannel): void => {
          this.channel = channel
          if (this.isDone) {
            this.drop()
            return
          }

          channel.pipeline
            .addLast<ReliableCodec>('codec', this.codec)
            .addLast<LinkReader>('reader', new LinkReader(this, false))
        })
        .connect({
          hostname: target.hostname.replace(/^\[|\]$/g, ''),
          port: Number(target.port),
        })
    } catch (cause) {
      this.fail(new Error('Connection failed', { cause }))
    }
  }
}
