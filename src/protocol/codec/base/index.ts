import {
  AttributeKey,
  ByteBuf,
  ByteToMessageDecoder,
  EncoderError,
  type Channel,
  type DecoderError,
  type DecoderOptions,
  type HandlerContext,
  type OutboundHandler,
} from '@netifyjs/netify'

import { Welcome } from '../../../control/welcome/index.ts'
import type { Invalid } from '../../../session/event/index.ts'
import type { Handoff } from '../../../shards/handoff/terms/index.ts'
import type { Handshake } from '../../../session/handshake/terms/index.ts'
import type { Protocol } from '../../base/index.ts'
import type { DirectWriter } from '../../direct/index.ts'
import { CodecInvalid } from '../invalid/index.ts'
import { CodecOutbound } from '../outbound/index.ts'
import type { InvalidRecorder } from '../recorder/index.ts'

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
   * Wire protocol that knows the format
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
   * Invalid-packet policy state for this connection
   */
  private readonly invalid: CodecInvalid

  /**
   * Packets the last decode produced
   */
  private produced: readonly O[]

  /**
   * Pipeline context for this codec once attached, or null
   */
  private context: HandlerContext | null

  /**
   * Whether the connection is still waiting for handshake completion
   */
  private handshaking: boolean

  /**
   * @param protocol wire protocol that knows the format
   * @param options buffering limits
   */
  protected constructor(protocol: Protocol, options: DecoderOptions = {}) {
    super(
      options.pooled === undefined
        ? {
            ...options,
            /**
             * Keep unpooled cumulation buffers by default
             */
            pooled: false,
          }
        : options,
    )

    this.protocol = protocol
    this.direct = protocol.straight()
    this.starts = []
    this.invalid = new CodecInvalid()
    this.produced = []
    this.context = null
    this.handshaking = protocol.handshake !== null
  }

  /**
   * Codec a channel was set up with, or null
   * @param channel active connection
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
    return this.invalid.bind(recorder)
  }

  /**
   * Whether this codec is the sole outbound handler and can write straight to the transport
   */
  public get soleOutbound(): boolean {
    return CodecOutbound.isSole(
      this.context,
      this.framed(),
      this.directFrame(),
      this.direct !== null,
    )
  }

  /**
   * Stages a packet straight into the socket slab and flushes
   * @param channel connection to write onto
   * @param message anything heading out
   */
  public sendDirect(channel: Channel, message: unknown): boolean {
    return this.encodeDirect(channel, message, true)
  }

  /**
   * Stages a packet straight into the socket slab without flushing
   * @param channel connection to write onto
   * @param message anything heading out
   */
  public stageDirect(channel: Channel, message: unknown): boolean {
    return this.encodeDirect(channel, message, false)
  }

  /**
   * Stages the front of a batch in one piece and says how many went in
   * @param channel connection to write onto
   * @param packets packets in order
   */
  public stageMany(channel: Channel, packets: readonly object[]): number {
    if (this.framed()) return 0

    return CodecOutbound.stageMany(this.direct, channel, packets)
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
   * @param _message anything heading out
   */
  public encodeRaw(_message: unknown): Uint8Array | string | null {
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
   * @param bytes packet as the protocol encodes it
   */
  public rawFrame(bytes: Uint8Array): Uint8Array | string | null {
    return bytes
  }

  /**
   * What a group sends this connection for a packet it already encoded
   * @param bytes packet as the protocol encodes it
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

    if (
      context.writesToSocket &&
      CodecOutbound.stage(this.direct, context.channel, message)
    ) {
      return
    }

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
   * @param packet decoded packet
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
    const isWelcome = out.some(
      (packet: O): boolean => packet instanceof Welcome,
    )
    this.invalid.stream(
      this.protocol,
      this.handshaking && !isWelcome,
      error,
      bytes,
      from,
      to,
      framed,
      (packet: Invalid): void => {
        this.push(out, packet as O, start)
      },
    )
  }

  /**
   * Applies the invalid-packet policy to a single WebSocket message, or null
   * @param context pipeline context for the connection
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
    return this.invalid.message(
      context,
      this.protocol,
      this.handshaking,
      error,
      bytes,
      from,
      to,
      framed,
    )
  }

  /**
   * Moves the reader back to a packet that was decoded and not handed on
   * @param input buffer the packet came from
   * @param message first packet not handed on
   */
  protected override rewind(input: ByteBuf, message: O): boolean {
    const start = this.starts[this.produced.indexOf(message)]
    if (start === undefined) return false

    input.readerIndex = start
    return true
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

    return CodecOutbound.writeDirect(
      this.protocol,
      this.direct,
      this.context,
      channel,
      message,
      flush,
    )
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
}
