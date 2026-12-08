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

import { PacketCodec } from '../../codec/index.ts'
import type { TextProtocol } from '../protocol/index.ts'

/**
 * A text protocol's packets, one per WebSocket text message
 * @class
 */
export class TextFrameCodec extends PacketCodec<object> {
  /**
   * Knows every packet
   */
  private readonly text: TextProtocol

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
  public constructor(protocol: TextProtocol, options: DecoderOptions) {
    super(protocol, options)

    this.text = protocol
    this.joining = false
    this.whole = false
  }

  /**
   * Reads the packet out of a text message, joining fragments first
   * @param context the connection
   * @param message a frame from the socket, or anything else
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (message instanceof TextWebSocketFrame && !this.joining) {
      if (message.finalFragment) {
        if (message.content.readableBytes > this.text.maxFrameLength) {
          throw new DecoderError('Frame is too large')
        }

        context.fireChannelRead(this.text.message(message.text()))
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

    if (message instanceof TextWebSocketFrame) {
      throw new DecoderError('Message is out of order')
    }

    if (
      message instanceof ContinuationWebSocketFrame ||
      message instanceof BinaryWebSocketFrame
    ) {
      throw new DecoderError('Message is not text')
    }

    context.fireChannelRead(message)
  }

  /**
   * Each packet goes out as its own text message
   */
  public override framed(): boolean {
    return true
  }

  /**
   * Wraps an encoded packet in a text message
   * @param bytes the packet as the protocol encodes it, delimiter included
   */
  public override frame(bytes: Uint8Array): TextWebSocketFrame {
    return new TextWebSocketFrame(bytes.subarray(0, bytes.length - 1))
  }

  /**
   * Sends each packet as its own text message
   * @param context where the frames go
   * @param message anything heading out
   */
  public override write(context: HandlerContext, message: unknown): void {
    let text: string | null
    try {
      text = this.text.text(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    context.write(text === null ? message : new TextWebSocketFrame(text))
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
    if (!this.whole) {
      if (input.readableBytes > this.text.maxFrameLength) {
        throw new DecoderError('Frame is too large')
      }

      return
    }

    this.whole = false
    const start = input.readerIndex
    const size = input.readableBytes
    if (size > this.text.maxFrameLength) {
      throw new DecoderError('Frame is too large')
    }

    this.push(out, this.text.message(input.readString(size)), start)
  }
}
