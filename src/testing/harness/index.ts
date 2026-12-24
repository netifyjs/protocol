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

import type {
  ClientEntities,
  EntityStore,
} from '../../client/entities/index.ts'
import { Ack, Resume, Resumed, State, Welcome } from '../../control/index.ts'
import type { PacketCodec } from '../../protocol/codec/index.ts'
import { Session } from '../../session/client/index.ts'
import { MessagePackProtocol } from '../../format/msgpack/protocol/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import { TextProtocol } from '../../format/text/protocol/index.ts'
import { FrameSink } from '../sink/index.ts'
import type { ProtocolTestTransport } from '../transport/index.ts'
import type { PacketDispatcher } from '../../dispatch/dispatcher/index.ts'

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

  /**
   * The client's side of the protocol, for handshakes, resume and entities
   */
  readonly client?: Protocol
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
   * Entities the client got, or null
   */
  private readonly store: EntityStore | null

  /**
   * Packets that were read past
   */
  private readonly passed: unknown[]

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
   * @param protocol the client's side of the protocol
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
    this.store = protocol.entities?.copies() ?? null
    this.passed = []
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

    const client = options.client ?? options.protocol
    if (
      client.role !== 'client' &&
      (options.protocol.resume !== null || options.protocol.entities !== null)
    ) {
      throw new Error("Test needs the client's protocol")
    }

    if (transport === 'websocket') {
      const codec = options.protocol.websocket()
      const sink = new FrameSink()
      const channel = EmbeddedChannel.of(sink, codec, options.dispatcher)
      channel.pipeline.fireUserEventTriggered(
        new WebSocketHandshakeComplete('/', new HttpHeaders(), null),
      )
      channel.checkException()

      const test = new ProtocolTest<U>(
        client,
        channel,
        'websocket',
        codec,
        sink,
      )
      test.greet()
      return test
    }

    const channel = EmbeddedChannel.of(
      options.protocol.codec(),
      options.dispatcher,
    )
    const test = new ProtocolTest<U>(client, channel, 'stream', null, null)
    test.greet()
    return test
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
   * Entities the client can see now
   */
  public get entities(): ClientEntities {
    if (this.store === null) throw new Error('Protocol has no entities')

    for (;;) {
      const packet = this.next()
      if (packet === null) return this.store.view

      this.passed.push(packet)
    }
  }

  /**
   * Reads and decodes the next outbound packet from the server, or null
   */
  public read<T = unknown>(): T | null {
    return (this.passed.shift() ?? this.next()) as T | null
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
   * Connects the way a client does
   */
  private greet(): void {
    const { handshake, role } = this.protocol
    if (role !== 'client') return

    if (handshake !== null) this.send(handshake.hello())
    if (this.session.internals.settling && !this.session.waiting) {
      this.send(Resume.of({ token: '', marks: [] }))
    }
  }

  /**
   * Next outbound packet the app cares about, or null
   */
  private next(): unknown {
    for (;;) {
      const packet =
        this.transport === 'websocket' ? this.nextFrame() : this.nextPacket()
      if (packet instanceof State) this.store?.apply(packet)
      else if (
        !(packet instanceof Welcome) &&
        !(packet instanceof Resumed) &&
        !(packet instanceof Ack)
      ) {
        return packet
      }
    }
  }

  /**
   * Next packet in a WebSocket frame, or null
   */
  private nextFrame(): unknown {
    const frame = this.frameSink?.take() ?? null
    return frame === null ? null : this.decodeFrame<unknown>(frame)
  }

  /**
   * Next packet on the stream, or null
   */
  private nextPacket(): unknown {
    const buffer = this.outboundBuffer
    if (buffer === null) return null

    for (;;) {
      if (buffer.readableBytes > 0) {
        const packet = this.protocol.decode(buffer)
        if (packet !== null) {
          if (buffer.readableBytes === 0) buffer.clear()
          else buffer.discardReadBytes()

          return packet
        }
      }

      const chunk = this.channel.readOutbound()
      if (chunk === null) return null

      buffer.writeBytes(chunk)
    }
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
