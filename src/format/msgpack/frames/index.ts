import {
  BinaryWebSocketFrame,
  ContinuationWebSocketFrame,
  DecoderError,
  EncoderError,
  TextWebSocketFrame,
  type ByteBuf,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { MessagePackProtocol } from '../protocol/index.ts'

/**
 * MessagePack packets, one per WebSocket binary message
 * @class
 */
export class MessagePackFrameCodec extends PacketCodec<object> {
  /**
   * Knows every packet
   */
  private readonly packets: MessagePackProtocol

  /**
   * Whether a fragmented message is still arriving
   */
  private joining: boolean

  /**
   * Whether the bytes held end a message
   */
  private whole: boolean

  /**
   * @param protocol knows every packet
   * @param options buffering limits
   */
  public constructor(protocol: MessagePackProtocol, options: DecoderOptions) {
    super(protocol, options)

    this.packets = protocol
    this.joining = false
    this.whole = false
  }

  /**
   * Reads the packet out of a binary message, joining fragments first
   * @param context the connection
   * @param message a frame from the socket, or anything else
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (message instanceof BinaryWebSocketFrame && !this.joining) {
      if (message.finalFragment) {
        const content = message.content
        const size = content.readableBytes
        if (size > this.packets.maxFrameLength) {
          this.fail(context, new DecoderError('Frame is too large'))
          return
        }

        const from = content.arrayOffset + content.readerIndex
        content.skipBytes(size)
        let decoded: object
        try {
          decoded = this.packets.readRange(content.array, from, from + size)
        } catch (error) {
          if (!this.protocol.handlesInvalid) {
            this.protocol.clearFailurePolicy()
            this.fail(context, error)
            return
          }

          const fatal = this.handleMessageInvalid(
            context,
            error,
            content.array,
            from,
            from + size,
            false,
          )
          if (fatal !== null) this.fail(context, fatal)
          return
        }

        context.fireChannelRead(decoded)
        return
      }

      this.joining = true
      this.whole = false
      super.channelRead(context, message.content)
      return
    }

    if (message instanceof ContinuationWebSocketFrame && this.joining) {
      this.whole = message.finalFragment
      this.joining = !message.finalFragment
      super.channelRead(context, message.content)
      return
    }

    if (message instanceof BinaryWebSocketFrame) {
      this.fail(context, new DecoderError('Message is out of order'))
      return
    }

    if (
      message instanceof ContinuationWebSocketFrame ||
      message instanceof TextWebSocketFrame
    ) {
      this.fail(context, new DecoderError('Message is not binary'))
      return
    }

    context.fireChannelRead(message)
  }

  /**
   * Resets fragment state, reports the error and closes the connection
   * @param context the connection
   * @param error what went wrong
   */
  private fail(context: HandlerContext, error: unknown): void {
    this.joining = false
    this.whole = false
    const failure =
      error instanceof DecoderError
        ? error
        : new DecoderError('Decoding failed', { cause: error })
    context.fireExceptionCaught(failure)
    void context.close()
  }

  /**
   * Each packet goes out as its own binary message
   */
  public override framed(): boolean {
    return true
  }

  /**
   * Supports raw binary writes on a native WebSocket
   */
  public override directFrame(): boolean {
    return true
  }

  /**
   * Encodes a packet into MessagePack bytes without a stream length prefix, or null
   * @param message anything heading out
   */
  public override encodeRaw(message: unknown): Uint8Array | null {
    if (
      message instanceof BinaryWebSocketFrame ||
      message instanceof TextWebSocketFrame
    ) {
      return null
    }

    return this.packets.message(message)
  }

  /**
   * Wraps raw MessagePack bytes in a WebSocket binary frame
   * @param payload raw MessagePack bytes
   */
  public override frameRaw(payload: Uint8Array | string): unknown {
    return payload instanceof Uint8Array
      ? new BinaryWebSocketFrame(payload)
      : payload
  }

  /**
   * Strips the stream length prefix for a native WebSocket binary message
   * @param bytes the packet as the protocol encodes it for a stream
   */
  public override rawFrame(bytes: Uint8Array): Uint8Array {
    return bytes.subarray(this.packets.lengthSize)
  }

  /**
   * Wraps an encoded packet in a binary message without its length
   * @param bytes the packet as the protocol encodes it for a stream
   */
  public override frame(bytes: Uint8Array): BinaryWebSocketFrame {
    return new BinaryWebSocketFrame(bytes.subarray(this.packets.lengthSize))
  }

  /**
   * Sends each packet as its own binary message
   * @param context where the frames go
   * @param message anything heading out
   */
  public override write(context: HandlerContext, message: unknown): void {
    if (
      message instanceof BinaryWebSocketFrame ||
      message instanceof TextWebSocketFrame
    ) {
      context.write(message)
      return
    }

    let bytes: Uint8Array | null
    try {
      bytes = this.packets.message(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    context.write(bytes === null ? message : new BinaryWebSocketFrame(bytes))
  }

  /**
   * Reads a fragmented message once its last fragment is in
   * @param context the connection
   * @param input the fragments so far
   * @param out where packets go
   */
  protected override decode(
    context: HandlerContext,
    input: ByteBuf,
    out: object[],
  ): void {
    if (input.readableBytes > this.packets.maxFrameLength) {
      throw new DecoderError('Frame is too large')
    }

    if (!this.whole) return

    this.whole = false
    const start = input.readerIndex
    const size = input.readableBytes
    if (!this.protocol.handlesInvalid) {
      this.push(out, this.unpack(input), start)
      return
    }

    const from = input.arrayOffset + start
    try {
      this.push(out, this.unpack(input), start)
    } catch (error) {
      if (!(error instanceof DecoderError)) {
        this.protocol.clearFailurePolicy()
        throw error
      }

      this.handleStreamInvalid(
        error,
        input.array,
        from,
        from + size,
        start,
        out,
        false,
      )
    }
  }

  /**
   * Reads every readable byte as one packet
   * @param content a whole message
   */
  private unpack(content: ByteBuf): object {
    const size = content.readableBytes
    if (size > this.packets.maxFrameLength) {
      throw new DecoderError('Frame is too large')
    }

    const from = content.arrayOffset + content.readerIndex
    content.skipBytes(size)
    return this.packets.readRange(content.array, from, from + size)
  }
}
