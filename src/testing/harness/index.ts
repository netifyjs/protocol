import {
  BinaryWebSocketFrame,
  ByteBuf,
  EmbeddedChannel,
  EncoderError,
  HttpHeaders,
  TextWebSocketFrame,
  WebSocketHandshakeComplete,
  type WebSocketFrame,
} from '@netifyjs/netify'

import type { PacketCodec } from '../../protocol/codec/index.ts'
import { Session } from '../../dispatch/session/index.ts'
import { MessagePackProtocol } from '../../format/msgpack/protocol/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { TextProtocol } from '../../format/text/protocol/index.ts'
import { FrameSink } from '../sink/index.ts'
import type { ProtocolTestTransport } from '../transport/index.ts'
import type { PacketDispatcher } from '../../dispatch/dispatcher/index.ts'

/**
 * Protocol capable of creating a WebSocket frame codec
 */
export type WebSocketCapable = Protocol & {
  /**
   * Builds a WebSocket frame codec for one connection
   */
  readonly websocket?: () => PacketCodec
}

/**
 * Configuration for opening an embedded protocol test harness
 */
export type ProtocolTestOptions<U = unknown> = {
  /**
   * Wire protocol under test
   */
  readonly protocol: Protocol

  /**
   * Dispatcher handling decoded packets
   */
  readonly dispatcher: PacketDispatcher<U>

  /**
   * Transport framing mode, stream by default
   */
  readonly transport?: ProtocolTestTransport
}

/**
 * In-memory harness for driving a protocol and dispatcher without real sockets
 * @class
 */
export class ProtocolTest<U = unknown> {
  /**
   * Embedded channel running the codec and dispatcher
   */
  public readonly channel: EmbeddedChannel

  /**
   * Wire protocol encoding inputs and decoding outputs
   */
  private readonly protocol: Protocol

  /**
   * Active transport mode
   */
  private readonly transport: ProtocolTestTransport

  /**
   * WebSocket frame codec for inbound framing, or null
   */
  private readonly frameCodec: PacketCodec | null

  /**
   * Outbound WebSocket frame sink, or null
   */
  private readonly frameSink: FrameSink | null

  /**
   * Cumulative stream buffer for multi-packet outbound writes, or null
   */
  private readonly outboundBuffer: ByteBuf | null

  /**
   * @param protocol wire protocol under test
   * @param channel embedded pipeline channel
   * @param transport transport framing mode
   * @param frameCodec WebSocket frame codec, or null
   * @param frameSink outbound WebSocket frame sink, or null
   */
  private constructor(
    protocol: Protocol,
    channel: EmbeddedChannel,
    transport: ProtocolTestTransport,
    frameCodec: PacketCodec | null,
    frameSink: FrameSink | null,
  ) {
    this.protocol = protocol
    this.channel = channel
    this.transport = transport
    this.frameCodec = frameCodec
    this.frameSink = frameSink
    this.outboundBuffer = transport === 'stream' ? ByteBuf.allocate(256) : null
  }

  /**
   * Opens an active embedded channel wired with the protocol codec and dispatcher
   * @param options protocol, dispatcher and transport framing
   */
  public static open<U = unknown>(
    options: ProtocolTestOptions<U>,
  ): ProtocolTest<U> {
    const transport = options.transport ?? 'stream'
    if (!['stream', 'websocket'].includes(transport)) {
      throw new Error('Transport is invalid')
    }

    if (transport === 'websocket') {
      const factory = (options.protocol as WebSocketCapable).websocket
      if (typeof factory !== 'function') {
        throw new Error('Protocol has no websocket codec')
      }

      const codec = factory.call(options.protocol)
      const sink = new FrameSink()
      const channel = EmbeddedChannel.of(sink, codec, options.dispatcher)
      channel.pipeline.fireUserEventTriggered(
        new WebSocketHandshakeComplete('/', new HttpHeaders(), null),
      )
      channel.checkException()

      return new ProtocolTest<U>(
        options.protocol,
        channel,
        'websocket',
        codec,
        sink,
      )
    }

    const channel = EmbeddedChannel.of(
      options.protocol.codec(),
      options.dispatcher,
    )
    return new ProtocolTest<U>(options.protocol, channel, 'stream', null, null)
  }

  /**
   * Session attached to the embedded channel
   */
  public get session(): Session<U> {
    return Session.of<U>(this.channel)
  }

  /**
   * Encodes a packet and feeds it into the inbound pipeline
   * @param packet client packet to send
   */
  public send(packet: object): void {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    if (this.transport === 'websocket' && this.frameCodec !== null) {
      this.channel.writeInbound(this.frameCodec.frame(bytes))
      return
    }

    this.channel.writeInbound(bytes)
  }

  /**
   * Feeds raw bytes or a raw WebSocket frame directly into the inbound pipeline
   * @param bytes raw wire payload
   */
  public sendRaw(bytes: Uint8Array): void {
    if (this.transport === 'websocket') {
      const frame =
        this.protocol instanceof TextProtocol
          ? new TextWebSocketFrame(bytes)
          : new BinaryWebSocketFrame(bytes)
      this.channel.writeInbound(frame)
      return
    }

    this.channel.writeInbound(bytes)
  }

  /**
   * Reads and decodes the next outbound packet from the server, or null
   */
  public read<T = unknown>(): T | null {
    if (this.transport === 'websocket') {
      const frame = this.frameSink?.take() ?? null
      if (frame === null) return null

      return this.decodeFrame<T>(frame)
    }

    const buffer = this.outboundBuffer
    if (buffer === null) return null

    for (;;) {
      if (buffer.readableBytes > 0) {
        const packet = this.protocol.decode(buffer)
        if (packet !== null) {
          if (buffer.readableBytes === 0) buffer.clear()
          else buffer.discardReadBytes()

          return packet as T
        }
      }

      const chunk = this.channel.readOutbound()
      if (chunk === null) return null

      buffer.writeBytes(chunk)
    }
  }

  /**
   * Drains every queued outbound packet in order
   */
  public readAll(): unknown[] {
    const packets: unknown[] = []
    for (;;) {
      const next = this.read<unknown>()
      if (next === null) return packets

      packets.push(next)
    }
  }

  /**
   * Reads the next outbound packet and verifies its class
   * @param type expected packet constructor
   */
  public expect<T>(type: new (...args: never[]) => T): T {
    const packet = this.read<unknown>()
    if (packet === null) throw new Error('Packet is missing')
    if (!(packet instanceof type)) throw new Error('Packet is unexpected')

    return packet
  }

  /**
   * Lets pending async work settle and rethrows uncaught pipeline errors
   */
  public settle(): Promise<void> {
    return this.channel.settle()
  }

  /**
   * Closes the embedded channel
   */
  public close(): Promise<void> {
    return this.channel.close()
  }

  /**
   * Decodes one outbound WebSocket frame according to the protocol format
   * @param frame captured outbound frame
   */
  private decodeFrame<T>(frame: WebSocketFrame): T | null {
    const content = frame.content
    const start = content.arrayOffset + content.readerIndex
    const size = content.readableBytes

    if (
      frame instanceof TextWebSocketFrame &&
      this.protocol instanceof TextProtocol
    ) {
      return this.protocol.decodeBytes(content.array, start, start + size) as T
    }

    if (
      frame instanceof BinaryWebSocketFrame &&
      this.protocol instanceof MessagePackProtocol
    ) {
      return this.protocol.read(
        content.array.subarray(start, start + size),
      ) as T
    }

    return this.protocol.decode(content) as T | null
  }
}
