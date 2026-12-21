import {
  BinaryWebSocketFrame,
  ByteBuf,
  ContinuationWebSocketFrame,
  DecoderError,
  EncoderError,
  TextWebSocketFrame,
  type DecoderOptions,
  type HandlerContext,
} from '@netifyjs/netify'

import { BinaryCodec } from '../codec/index.ts'
import type { BinaryProtocol } from '../protocol/index.ts'

/**
 * A binary protocol's packets inside WebSocket binary messages
 * @class
 */
export class BinaryFrameCodec extends BinaryCodec {
  /**
   * Knows every packet
   */
  private readonly packets: BinaryProtocol

  /**
   * Whether a fragmented binary message is still arriving
   */
  private joining: boolean

  /**
   * @param protocol knows the frame layout and every packet
   * @param options buffering limits
   */
  public constructor(protocol: BinaryProtocol, options: DecoderOptions) {
    super(protocol, options)

    this.packets = protocol
    this.joining = false
  }

  /**
   * Reads the packets out of a binary message
   * @param context the connection
   * @param message a frame from the socket, or anything else
   */
  public override channelRead(context: HandlerContext, message: unknown): void {
    if (message instanceof BinaryWebSocketFrame && !this.joining) {
      this.joining = !message.finalFragment
      super.channelRead(context, message.content)
      return
    }

    if (message instanceof ContinuationWebSocketFrame && this.joining) {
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

    super.channelRead(context, message)
  }

  /**
   * Resets fragment state, reports the error and closes the connection
   * @param context the connection
   * @param error what went wrong
   */
  private fail(context: HandlerContext, error: DecoderError): void {
    this.joining = false
    context.fireExceptionCaught(error)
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
   * Encodes a packet into raw binary message bytes, or null
   * @param message anything heading out
   */
  public override encodeRaw(message: unknown): Uint8Array | null {
    if (
      message instanceof BinaryWebSocketFrame ||
      message instanceof TextWebSocketFrame ||
      message instanceof ByteBuf ||
      message instanceof Uint8Array
    ) {
      return null
    }

    return this.packets.encode(message)
  }

  /**
   * Wraps raw binary bytes in a WebSocket binary frame
   * @param payload raw binary message bytes
   */
  public override frameRaw(payload: Uint8Array | string): unknown {
    return payload instanceof Uint8Array
      ? new BinaryWebSocketFrame(payload)
      : payload
  }

  /**
   * Wraps an encoded packet in a binary message
   * @param bytes the packet as the protocol encodes it
   */
  public override frame(bytes: Uint8Array): BinaryWebSocketFrame {
    return new BinaryWebSocketFrame(bytes)
  }

  /**
   * Sends each packet as its own binary message
   * @param context where the frames go
   * @param message anything heading out
   */
  public override write(context: HandlerContext, message: unknown): void {
    if (
      message instanceof BinaryWebSocketFrame ||
      message instanceof TextWebSocketFrame ||
      message instanceof ByteBuf ||
      message instanceof Uint8Array
    ) {
      context.write(message)
      return
    }

    let bytes: Uint8Array | null
    try {
      bytes = this.packets.encode(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    context.write(bytes === null ? message : new BinaryWebSocketFrame(bytes))
  }
}
