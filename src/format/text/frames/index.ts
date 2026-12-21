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
        const raw = message.rawText
        if (raw !== null) {
          const cached = message.textByteLength
          const size =
            cached >= 0
              ? cached
              : raw.length * 3 <= this.text.maxFrameLength
                ? -1
                : Buffer.byteLength(raw, 'utf8')
          if (size > this.text.maxFrameLength) {
            this.fail(context, new DecoderError('Frame is too large'))
            return
          }

          let decoded: object
          try {
            decoded = this.text.decodeString(raw, cached)
          } catch (error) {
            if (!this.protocol.handlesInvalid) {
              this.protocol.clearFailurePolicy()
              this.fail(context, error)
              return
            }

            const bytes = Buffer.from(raw, 'utf8')
            const fatal = this.handleMessageInvalid(
              context,
              error,
              bytes,
              0,
              bytes.length,
              false,
            )
            if (fatal !== null) this.fail(context, fatal)
            return
          }

          context.fireChannelRead(decoded)
          return
        }

        const content = message.content
        const size = content.readableBytes
        if (size > this.text.maxFrameLength) {
          this.fail(context, new DecoderError('Frame is too large'))
          return
        }

        const start = content.arrayOffset + content.readerIndex
        let decoded: object
        try {
          decoded = this.text.decodeBytes(content.array, start, start + size)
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
            start,
            start + size,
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

    if (message instanceof TextWebSocketFrame) {
      this.fail(context, new DecoderError('Message is out of order'))
      return
    }

    if (
      message instanceof ContinuationWebSocketFrame ||
      message instanceof BinaryWebSocketFrame
    ) {
      this.fail(context, new DecoderError('Message is not text'))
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
   * Each packet goes out as its own text message
   */
  public override framed(): boolean {
    return true
  }

  /**
   * Supports raw text writes on a native WebSocket
   */
  public override directFrame(): boolean {
    return true
  }

  /**
   * Encodes a packet into raw text without a stream delimiter, or null
   * @param message anything heading out
   */
  public override encodeRaw(message: unknown): string | null {
    if (
      message instanceof TextWebSocketFrame ||
      message instanceof BinaryWebSocketFrame
    ) {
      return null
    }

    return this.text.text(message)
  }

  /**
   * Wraps raw text in a WebSocket text frame
   * @param payload raw text message
   */
  public override frameRaw(payload: Uint8Array | string): unknown {
    return typeof payload === 'string'
      ? TextWebSocketFrame.wrapInto(
          payload,
          Buffer.byteLength(payload, 'utf8'),
          new TextWebSocketFrame(''),
        )
      : payload
  }

  /**
   * Decodes pre-encoded stream bytes into raw text without the delimiter
   * @param bytes the packet as the protocol encodes it, delimiter included
   */
  public override rawFrame(bytes: Uint8Array): string {
    const length = bytes.length > 0 ? bytes.length - 1 : 0
    return this.text.decodeText(bytes, 0, length)
  }

  /**
   * Wraps an encoded packet in a text message
   * @param bytes the packet as the protocol encodes it, delimiter included
   */
  public override frame(bytes: Uint8Array): TextWebSocketFrame {
    const length = bytes.length > 0 ? bytes.length - 1 : 0
    const text = this.text.decodeText(bytes, 0, length)
    return TextWebSocketFrame.wrapInto(text, length, new TextWebSocketFrame(''))
  }

  /**
   * Sends each packet as its own text message
   * @param context where the frames go
   * @param message anything heading out
   */
  public override write(context: HandlerContext, message: unknown): void {
    if (
      message instanceof TextWebSocketFrame ||
      message instanceof BinaryWebSocketFrame
    ) {
      context.write(message)
      return
    }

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

    const offset = input.arrayOffset + start
    input.skipBytes(size)
    if (!this.protocol.handlesInvalid) {
      this.push(
        out,
        this.text.decodeBytes(input.array, offset, offset + size),
        start,
      )
      return
    }

    try {
      this.push(
        out,
        this.text.decodeBytes(input.array, offset, offset + size),
        start,
      )
    } catch (error) {
      if (!(error instanceof DecoderError)) {
        this.protocol.clearFailurePolicy()
        throw error
      }

      this.handleStreamInvalid(
        error,
        input.array,
        offset,
        offset + size,
        start,
        out,
        false,
      )
    }
  }
}
