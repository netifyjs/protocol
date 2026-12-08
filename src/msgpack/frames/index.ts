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
        context.fireChannelRead(this.unpack(message.content))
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
      throw new DecoderError('Message is out of order')
    }

    if (
      message instanceof ContinuationWebSocketFrame ||
      message instanceof TextWebSocketFrame
    ) {
      throw new DecoderError('Message is not binary')
    }

    context.fireChannelRead(message)
  }

  /**
   * Each packet goes out as its own binary message
   */
  public override framed(): boolean {
    return true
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
    this.push(out, this.unpack(input), start)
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
    return this.packets.read(content.array.subarray(from, from + size))
  }
}
