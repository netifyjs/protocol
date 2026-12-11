import {
  AttributeKey,
  ByteBuf,
  ByteToMessageDecoder,
  DecoderError,
  EncoderError,
  WebSocketChannel,
  type Channel,
  type DecoderOptions,
  type HandlerContext,
  type OutboundHandler,
} from '@netifyjs/netify'

import { Invalid } from '../dispatch/event/index.ts'
import type { Handoff } from '../handoff/terms/index.ts'
import type { Handshake } from '../handshake/terms/index.ts'
import type { DirectWriter, Protocol } from '../protocol/index.ts'

/**
 * Shared invalid-packet counter owned by a session
 */
type InvalidRecorder = {
  /**
   * Records one invalid inbound packet and returns the cumulative count
   */
  recordInvalid(): number
}

/**
 * Base for a protocol's pipeline handler, decoding packets in and encoding them out
 * @class
 */
export abstract class PacketCodec<O = unknown>
  extends ByteToMessageDecoder<O>
  implements OutboundHandler
{
  /**
   * Where a channel keeps its codec
   */
  private static readonly key: AttributeKey<PacketCodec> =
    new AttributeKey<PacketCodec>('netify:protocol:codec')

  /**
   * The protocol that knows the wire format
   */
  public readonly protocol: Protocol

  /**
   * Writes some packets straight into the outbound bytes, or null
   */
  private readonly direct: DirectWriter | null

  /**
   * Where each packet of the last decode began
   */
  private readonly starts: number[]

  /**
   * Packets the last decode produced
   */
  private produced: readonly O[]

  /**
   * Cumulative invalid inbound packets seen on this connection before session binding
   */
  private invalidHits: number

  /**
   * Session invalid-packet counter shared across codec and RPC, or null
   */
  private invalidRecorder: InvalidRecorder | null

  /**
   * Pipeline context for this codec once attached, or null
   */
  private context: HandlerContext | null

  /**
   * Whether the connection is still waiting for handshake completion
   */
  private handshaking: boolean

  /**
   * @param protocol the protocol that knows the wire format
   * @param options buffering limits
   */
  protected constructor(protocol: Protocol, options: DecoderOptions = {}) {
    super(
      options.pooled === undefined ? { ...options, pooled: false } : options,
    )

    this.protocol = protocol
    this.direct = protocol.straight()
    this.starts = []
    this.produced = []
    this.invalidHits = 0
    this.invalidRecorder = null
    this.context = null
    this.handshaking = protocol.handshake !== null
  }

  /**
   * The codec a channel was set up with, or null
   * @param channel the connection
   */
  public static on(channel: Channel): PacketCodec | null {
    return channel.attributes.get<PacketCodec>(PacketCodec.key)
  }

  /**
   * Puts itself on the channel
   * @param context its place in the pipeline
   */
  public handlerAdded(context: HandlerContext): void {
    this.context = context
    context.channel.attributes.set<PacketCodec>(PacketCodec.key, this)
  }

  /**
   * Takes itself off the channel and hands on leftover bytes
   * @param context its place in the pipeline
   */
  public override handlerRemoved(context: HandlerContext): void {
    if (this.context === context) this.context = null

    const attributes = context.channel.attributes
    if (attributes.get<PacketCodec>(PacketCodec.key) === this) {
      attributes.delete<PacketCodec>(PacketCodec.key)
    }

    super.handlerRemoved(context)
  }

  /**
   * Marks handshake completion
   */
  public markReady(): void {
    this.handshaking = false
  }

  /**
   * Shares a session's invalid-packet counter and returns hits recorded prior to binding
   * @param recorder session counter to increment on invalid frames
   */
  public bindInvalid(recorder: InvalidRecorder): number {
    this.invalidRecorder = recorder
    const previous = this.invalidHits
    this.invalidHits = 0
    return previous
  }

  /**
   * Whether this codec is the sole outbound handler and can write straight to the transport
   */
  public get soleOutbound(): boolean {
    const context = this.context
    if (
      context === null ||
      !context.writesToSocket ||
      !context.flushesToSocket
    ) {
      return false
    }

    if (this.framed()) {
      if (
        !(context.channel instanceof WebSocketChannel) ||
        !this.directFrame()
      ) {
        return false
      }
    } else if (this.direct === null) {
      return false
    }

    for (
      let cursor = context.next;
      cursor !== null && cursor.next !== null;
      cursor = cursor.next
    ) {
      const handler = cursor.handler as {
        readonly write?: unknown
        readonly flush?: unknown
      }
      if (
        typeof handler.write === 'function' ||
        typeof handler.flush === 'function'
      ) {
        return false
      }
    }

    return true
  }

  /**
   * Stages a packet straight into the socket slab and flushes, false if fallback is needed
   * @param channel connection to write onto
   * @param message anything heading out
   */
  public sendDirect(channel: Channel, message: unknown): boolean {
    return this.encodeDirect(channel, message, true)
  }

  /**
   * Stages a packet straight into the socket slab without flushing, false if fallback is needed
   * @param channel connection to write onto
   * @param message anything heading out
   */
  public stageDirect(channel: Channel, message: unknown): boolean {
    return this.encodeDirect(channel, message, false)
  }

  /**
   * Writes a packet straight to the transport, optionally flushing afterwards
   * @param channel connection to write onto
   * @param message anything heading out
   * @param flush whether to flush the outbound buffer immediately
   */
  private encodeDirect(
    channel: Channel,
    message: unknown,
    flush: boolean,
  ): boolean {
    if (this.framed()) return this.encodeDirectFrame(channel, message, flush)

    const writer = this.direct
    if (writer === null) return false

    let room: number
    try {
      room = writer.measure(message)
    } catch (cause) {
      this.context?.fireExceptionCaught(
        new EncoderError('Encoding failed', { cause }),
      )
      return true
    }

    if (room < 0) return false

    const offset = channel.reserve(room)
    if (offset < 0) {
      let bytes: Uint8Array | null
      try {
        bytes = this.protocol.encode(message)
      } catch (cause) {
        this.context?.fireExceptionCaught(
          new EncoderError('Encoding failed', { cause }),
        )
        return true
      }

      if (bytes === null) return false

      channel.queueOutbound(bytes)
      if (flush) channel.flushDirect()
      return true
    }

    let taken: number
    try {
      taken = writer.write(message, channel.stagingBuffer, offset)
    } catch (cause) {
      channel.commit(room)
      this.context?.fireExceptionCaught(
        new EncoderError('Encoding failed', { cause }),
      )
      return true
    }

    channel.commit(taken < 0 ? room : room - taken)
    if (taken < 0) return false
    if (flush) channel.flushDirect()
    return true
  }

  /**
   * Encodes a framed packet straight onto a native WebSocket channel
   * @param channel native WebSocket channel
   * @param message anything heading out
   * @param flush whether to flush the outbound buffer immediately
   */
  private encodeDirectFrame(
    channel: Channel,
    message: unknown,
    flush: boolean,
  ): boolean {
    let raw: Uint8Array | string | null
    try {
      raw = this.encodeRaw(message)
    } catch (cause) {
      this.context?.fireExceptionCaught(
        new EncoderError('Encoding failed', { cause }),
      )
      return true
    }

    if (raw === null) return false

    channel.queueOutbound(raw)
    if (flush) channel.flushDirect()
    return true
  }

  /**
   * Versions and features the protocol agrees on first, or null
   */
  public get handshake(): Handshake | null {
    return this.protocol.handshake
  }

  /**
   * How the protocol moves players between shards, or null
   */
  public get handoff(): Handoff | null {
    return this.protocol.handoff
  }

  /**
   * Whether a group has to wrap encoded packets for this connection
   */
  public framed(): boolean {
    return false
  }

  /**
   * Whether this framed codec supports raw outbound writes on a native WebSocket
   */
  public directFrame(): boolean {
    return false
  }

  /**
   * Encodes a packet into a raw WebSocket payload, or null
   * @param message anything heading out
   */
  public encodeRaw(message: unknown): Uint8Array | string | null {
    if (message === null) return null

    return null
  }

  /**
   * Wraps a raw WebSocket payload in a pipeline frame
   * @param payload raw binary bytes or text string
   */
  public frameRaw(payload: Uint8Array | string): unknown {
    return payload
  }

  /**
   * Converts pre-encoded stream bytes into a raw WebSocket payload, or null
   * @param bytes the packet as the protocol encodes it
   */
  public rawFrame(bytes: Uint8Array): Uint8Array | string | null {
    return bytes
  }

  /**
   * What a group sends this connection for a packet it already encoded
   * @param bytes the packet as the protocol encodes it
   */
  public frame(bytes: Uint8Array): unknown {
    return bytes
  }

  /**
   * Encodes packets and lets everything else through
   * @param context where the bytes go
   * @param message anything heading out
   */
  public write(context: HandlerContext, message: unknown): void {
    if (message instanceof ByteBuf || message instanceof Uint8Array) {
      context.write(message)
      return
    }

    if (context.writesToSocket && this.stage(context, message)) return

    let bytes: Uint8Array | null
    try {
      bytes = this.protocol.encode(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    context.write(bytes ?? message)
  }

  /**
   * Adds a decoded packet and notes where its bytes began
   * @param out where finished packets go
   * @param packet what was decoded
   * @param start reader index of its first byte
   */
  protected push(out: O[], packet: O, start: number): void {
    if (out.length === 0) this.starts.length = 0

    this.produced = out
    this.starts.push(start)
    out.push(packet)
  }

  /**
   * Applies the invalid-packet policy to a failed framed stream packet
   * @param error decode error raised for the frame
   * @param bytes backing array holding the offending frame
   * @param from first byte of the offending frame
   * @param to index just past the offending frame
   * @param start reader index where the frame began
   * @param out decoded output batch
   * @param framed whether a stream length header precedes the payload
   */
  protected handleStreamInvalid(
    error: DecoderError,
    bytes: Uint8Array,
    from: number,
    to: number,
    start: number,
    out: O[],
    framed: boolean,
  ): void {
    if (this.handshaking) {
      this.protocol.clearFailurePolicy()
      throw error
    }

    const policy = this.protocol.policyFor(bytes.subarray(from, to), framed)
    if (policy.action === 'close') throw error

    const count = this.recordInvalidHit()
    if (policy.action === 'emit') {
      this.push(
        out,
        Invalid.of(error, bytes.slice(from, to), count) as O,
        start,
      )
    }

    if (policy.maxPerSession > 0 && count >= policy.maxPerSession) {
      throw new DecoderError('Too many invalid packets')
    }
  }

  /**
   * Applies the invalid-packet policy to a single WebSocket message, returning a fatal error or null
   * @param context the connection
   * @param error decode error raised for the message
   * @param bytes backing array holding the offending message
   * @param from first byte of the offending message
   * @param to index just past the offending message
   * @param framed whether a stream length header precedes the payload
   */
  protected handleMessageInvalid(
    context: HandlerContext,
    error: unknown,
    bytes: Uint8Array,
    from: number,
    to: number,
    framed: boolean,
  ): DecoderError | null {
    if (!(error instanceof DecoderError)) {
      this.protocol.clearFailurePolicy()
      return new DecoderError('Decoding failed', { cause: error })
    }

    if (this.handshaking) {
      this.protocol.clearFailurePolicy()
      return error
    }

    const policy = this.protocol.policyFor(bytes.subarray(from, to), framed)
    if (policy.action === 'close') return error

    const count = this.recordInvalidHit()
    if (policy.action === 'emit') {
      context.fireChannelRead(Invalid.of(error, bytes.slice(from, to), count))
    }

    if (policy.maxPerSession > 0 && count >= policy.maxPerSession) {
      return new DecoderError('Too many invalid packets')
    }

    return null
  }

  /**
   * Increments the shared session invalid counter, or the local fallback
   */
  private recordInvalidHit(): number {
    if (this.invalidRecorder !== null) {
      return this.invalidRecorder.recordInvalid()
    }

    this.invalidHits += 1
    return this.invalidHits
  }

  /**
   * Moves the reader back to a packet that was decoded and not handed on
   * @param input the buffer the packet came from
   * @param message the first packet not handed on
   */
  protected override rewind(input: ByteBuf, message: O): boolean {
    const start = this.starts[this.produced.indexOf(message)]
    if (start === undefined) return false

    input.readerIndex = start
    return true
  }

  /**
   * Writes a packet straight into the channel's staging slab, false if it can't
   * @param context next to the socket
   * @param message anything heading out
   */
  private stage(context: HandlerContext, message: unknown): boolean {
    const writer = this.direct
    const room = writer === null ? -1 : writer.measure(message)
    if (writer === null || room < 0) return false

    const channel = context.channel
    const offset = channel.reserve(room)
    if (offset < 0) return false

    let taken = -1
    try {
      taken = writer.write(message, channel.stagingBuffer, offset)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    } finally {
      channel.commit(taken < 0 ? room : room - taken)
    }

    return taken >= 0
  }
}
