import {
  CloseWebSocketFrame,
  ContinuationWebSocketFrame,
  DecoderError,
  DuplexHandlerAdapter,
  EncoderError,
  WebSocketCloseStatus,
  WebSocketFrame,
  type HandlerContext,
} from '@netifyjs/netify'

import { Reassembly } from '../reassembly/index.ts'

/**
 * Base for handlers that trade whole WebSocket messages for typed ones
 * @class
 */
export abstract class MessageBridge extends DuplexHandlerAdapter {
  /**
   * Longest message a stock server takes or sends
   */
  public static readonly defaultLimit: number = 512_000

  /**
   * Longest message in bytes
   */
  protected readonly limit: number

  /**
   * Joins fragmented messages
   */
  private readonly reassembly: Reassembly

  /**
   * @param limit longest message in bytes
   */
  protected constructor(limit: number = MessageBridge.defaultLimit) {
    super()

    if (!Number.isInteger(limit) || limit <= 0) {
      throw new RangeError('Message limit is invalid')
    }

    this.limit = limit
    this.reassembly = new Reassembly(limit)
  }

  /**
   * Passes on what each whole message holds
   * @param context the connection
   * @param message a frame, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (!(message instanceof WebSocketFrame) || !this.takes(message)) {
      return context.fireChannelRead(message)
    }

    let whole: Uint8Array | null
    try {
      whole = this.reassembly.add(message)
    } catch (cause) {
      void context.writeAndFlush(
        new CloseWebSocketFrame(WebSocketCloseStatus.MESSAGE_TOO_BIG.code),
      )
      return context.fireExceptionCaught(
        new DecoderError('Message is too large', { cause }),
      )
    }

    if (whole === null) return

    let decoded: readonly unknown[]
    try {
      decoded = this.decode(whole)
    } catch (cause) {
      return context.fireExceptionCaught(
        new DecoderError('Decoding failed', { cause }),
      )
    }

    return MessageBridge.deliver(context, decoded)
  }

  /**
   * Sends each typed message as one WebSocket message
   * @param context the connection
   * @param message anything heading out
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    let frame: WebSocketFrame | null
    try {
      frame = this.encode(message)
    } catch (cause) {
      void context.close()
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return context.write(frame ?? message)
  }

  /**
   * Sends without a promise, false for other messages
   * @param context the connection
   * @param message anything heading out
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    let frame: WebSocketFrame | null
    try {
      frame = this.encode(message)
    } catch (cause) {
      void context.close()
      throw new EncoderError('Encoding failed', { cause })
    }

    if (frame === null) return false
    context.writeSync(frame)

    return true
  }

  /**
   * Refuses a message that's over the limit
   * @param size bytes in the message
   */
  protected check(size: number): void {
    if (size > this.limit) throw new RangeError('Message is too large')
  }

  /**
   * Hands messages on one after another
   * @param context the connection
   * @param decoded what one WebSocket message held
   */
  private static async deliver(
    context: HandlerContext,
    decoded: readonly unknown[],
  ): Promise<void> {
    for (const message of decoded) {
      await context.fireChannelRead(message)
    }
  }

  /**
   * Whether a frame belongs to a message this bridge reads
   * @param frame a data frame
   */
  private takes(frame: WebSocketFrame): boolean {
    if (frame instanceof ContinuationWebSocketFrame) return this.reassembly.open

    return this.starts(frame)
  }

  /**
   * Whether a frame opens a message this bridge reads
   * @param frame a data frame
   */
  protected abstract starts(frame: WebSocketFrame): boolean

  /**
   * The typed messages in one WebSocket message
   * @param whole every byte of the message
   */
  protected abstract decode(whole: Uint8Array): readonly unknown[]

  /**
   * The frame for a typed message, or null
   * @param message anything heading out
   */
  protected abstract encode(message: unknown): WebSocketFrame | null
}
