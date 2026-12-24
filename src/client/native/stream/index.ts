import {
  Bootstrap,
  CloseWebSocketFrame,
  HttpClientCodec,
  HttpObjectAggregator,
  WebSocketClientProtocolHandler,
  type Channel,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import { CodecOutbound } from '../../../protocol/codec/outbound/index.ts'
import type { DirectWriter } from '../../../protocol/direct/index.ts'
import type { ResumeData } from '../../../session/resume/log/index.ts'
import type { LaneMode } from '../../../session/resume/mode/index.ts'
import type { LinkEvents } from '../../link/index.ts'
import { NativeLinkBase } from '../base/index.ts'
import { CloseNotice } from '../notice/index.ts'
import type { NativeClientOptions } from '../options/index.ts'
import { LinkReader } from '../reader/index.ts'

/**
 * Client link over TCP, TLS or a WebSocket
 * @class
 */
export class StreamLink extends NativeLinkBase {
  /**
   * Lane for built-in packets
   */
  public readonly control: number

  /**
   * Always null, a stream never loses packets
   */
  public readonly loose: number | null

  /**
   * Largest upgrade response to accept
   */
  private static readonly maxResponse: number = 64 * 1024

  /**
   * Milliseconds the server gets to answer a close frame
   */
  private static readonly closeTimeout: number = 2000

  /**
   * Server address
   */
  private readonly target: URL

  /**
   * Settings from the caller
   */
  private readonly options: NativeClientOptions

  /**
   * Codec on this connection
   */
  private readonly codec: PacketCodec | null

  /**
   * Writes packets straight into the socket's bytes, or null
   */
  private readonly writer: DirectWriter | null

  /**
   * How the server closed, or null
   */
  private readonly notice: CloseNotice | null

  /**
   * Calls off a connect in progress
   */
  private readonly aborter: AbortController

  /**
   * Connection underneath, or null
   */
  private channel: Channel | null

  /**
   * Whether the server let the connection in
   */
  private admitted: boolean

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

    this.control = 0
    this.loose = null
    const framed = target.protocol === 'ws:' || target.protocol === 'wss:'
    this.target = target
    this.options = options
    this.codec = framed ? options.protocol.websocket() : null
    this.writer = framed ? null : options.protocol.straight()
    this.notice = framed ? new CloseNotice() : null
    this.aborter = new AbortController()
    this.channel = null
    this.admitted = false

    void this.connect()
  }

  /**
   * Lets the codec report broken packets again
   */
  public settle(): void {
    if (this.channel === null) return

    PacketCodec.on(this.channel)?.markReady()
  }

  /**
   * Streams keep everything in order
   */
  public modeOf(): LaneMode {
    return 'counted'
  }

  /**
   * Streams have one lane
   */
  public laneOf(): number {
    return 0
  }

  /**
   * Encodes a packet and sends it
   * @param packet outbound packet
   */
  public override send(packet: object): void {
    if (this.stage(packet)) this.channel?.flushDirect()
    else super.send(packet)
  }

  /**
   * Sends encoded bytes
   * @param _lane lane number
   * @param data encoded packet
   */
  public transmit(_lane: number, data: ResumeData): void {
    const { channel } = this
    if (channel === null || typeof data === 'string') return

    if (this.codec === null) channel.send(data)
    else channel.writeAndFlush(this.codec.frame(data))
  }

  /**
   * Notes that the server let the connection in
   */
  protected attach(): void {
    this.admitted = true
  }

  /**
   * Says goodbye and closes
   * @param code WebSocket close code, or null
   * @param reason text for the server
   */
  protected hangUp(code: number | null, reason: string): void {
    const channel = this.channel
    if (
      channel === null ||
      this.notice === null ||
      !this.admitted ||
      !channel.isActive
    ) {
      this.drop()
      return
    }

    try {
      channel.writeAndFlush(new CloseWebSocketFrame(code, reason))
    } catch (error) {
      this.drop()
      throw error
    }

    const timer = setTimeout((): void => {
      this.drop()
    }, StreamLink.closeTimeout)
    timer.unref()
    void channel.closed.then((): void => {
      clearTimeout(timer)
    })
  }

  /**
   * Closes right away
   */
  protected drop(): void {
    this.aborter.abort()
    void this.channel?.close()
  }

  /**
   * Close code to report
   * @param faulty whether something went wrong on the way
   */
  protected override closeCode(faulty: boolean): number {
    return this.notice?.code ?? super.closeCode(faulty)
  }

  /**
   * Close reason to report
   */
  protected override closeReason(): string {
    return this.notice?.reason ?? ''
  }

  /**
   * Writes a packet straight into the socket's bytes, false if it can't
   * @param packet outbound packet
   */
  private stage(packet: object): boolean {
    const { channel } = this
    if (channel === null || !this.isOpen) return false

    try {
      return CodecOutbound.stage(this.writer, channel, packet)
    } catch {
      return false
    }
  }

  /**
   * Opens the connection
   */
  private async connect(): Promise<void> {
    const { protocol, hostname, port } = this.target
    const secure = protocol === 'tls:' || protocol === 'wss:'
    const fallback = protocol === 'wss:' ? 443 : 80

    try {
      await new Bootstrap()
        .options({ tls: secure ? (this.options.tls ?? true) : false })
        .handler((channel: Channel): void => {
          this.build(channel)
        })
        .connect(
          {
            hostname: hostname.replace(/^\[|\]$/g, ''),
            port: port === '' ? fallback : Number(port),
          },
          { signal: this.aborter.signal },
        )
    } catch (cause) {
      this.fail(new Error('Connection failed', { cause }))
    }
  }

  /**
   * Fills the pipeline
   * @param channel fresh connection
   */
  private build(channel: Channel): void {
    this.channel = channel

    const { pipeline } = channel
    const codec = this.codec
    const notice = this.notice
    if (codec === null || notice === null) {
      pipeline
        .addLast('codec', this.protocol.codec())
        .addLast<LinkReader>('reader', new LinkReader(this, true))
      return
    }

    pipeline
      .addLast<HttpClientCodec>('http', new HttpClientCodec())
      .addLast<HttpObjectAggregator>(
        'aggregator',
        new HttpObjectAggregator(StreamLink.maxResponse),
      )
      .addLast<CloseNotice>('notice', notice)
      .addLast<WebSocketClientProtocolHandler>('websocket', this.upgrade())
      .addLast<PacketCodec>('codec', codec)
      .addLast<LinkReader>('reader', new LinkReader(this, false))
  }

  /**
   * Asks the server for a WebSocket
   */
  private upgrade(): WebSocketClientProtocolHandler {
    const { protocols, headers } = this.options
    const largest = this.options.maxMessageSize ?? this.protocol.largestFrame

    return new WebSocketClientProtocolHandler({
      uri: this.target.href,
      subprotocols:
        typeof protocols === 'string' ? [protocols] : (protocols ?? []),
      maxFramePayloadLength: largest,
      maxMessagePayloadLength: largest,
      ...(headers === undefined ? {} : { headers }),
    })
  }
}
