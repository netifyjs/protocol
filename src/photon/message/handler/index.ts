import {
  DuplexHandlerAdapter,
  EncoderError,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../codec/index.ts'
import { Envelope } from '../../envelope/index.ts'
import type { MessageFormat } from '../format/index.ts'
import type { PhotonPeer } from '../peer/index.ts'
import { WireMessage } from '../wire/index.ts'

/**
 * Base for the two ends of the message layer
 * @class
 */
export abstract class MessageHandlerAdapter extends DuplexHandlerAdapter {
  /**
   * What's known about the connection
   */
  protected readonly peer: PhotonPeer

  /**
   * Reads and writes what the transport carries
   */
  protected readonly format: MessageFormat

  /**
   * @param peer what's known about the connection
   * @param format reads and writes what the transport carries
   */
  protected constructor(peer: PhotonPeer, format: MessageFormat) {
    super()

    this.peer = peer
    this.format = format
  }

  /**
   * Hangs up on a client too slow to take its frames
   * @param context the connection
   * @param error what went wrong
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): Promise<void> {
    if (PacketCodec.overflowed(error)) void context.close()

    return context.fireExceptionCaught(error)
  }

  /**
   * Sends envelopes and messages in the connection's format
   * @param context where the write goes
   * @param message anything heading out
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    const wire = MessageHandlerAdapter.wire(message)
    if (wire === null) return context.write(message)

    let unit: unknown
    try {
      unit = this.unit(wire)
    } catch (cause) {
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return unit === null ? Promise.resolve() : context.write(unit)
  }

  /**
   * Sends without a promise, false for other messages
   * @param context where the write goes
   * @param message anything heading out
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    const wire = MessageHandlerAdapter.wire(message)
    if (wire === null) return false

    let unit: unknown
    try {
      unit = this.unit(wire)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    if (unit !== null) context.writeSync(unit)
    return true
  }

  /**
   * Sends a message of the layer's own now
   * @param context the connection
   * @param message what to send
   */
  protected send(context: HandlerContext, message: WireMessage): Promise<void> {
    let unit: unknown
    try {
      unit = this.unit(message)
    } catch (cause) {
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return unit === null ? Promise.resolve() : context.writeAndFlush(unit)
  }

  /**
   * The message behind something the application wrote, or null
   * @param message anything heading out
   */
  private static wire(message: unknown): WireMessage | null {
    if (message instanceof WireMessage) return message
    if (message instanceof Envelope) {
      return WireMessage.enveloped(message as Envelope)
    }

    return null
  }

  /**
   * Notes a message that goes no further
   * @param context the connection
   * @param text what happened
   * @param err what went wrong, or nothing
   */
  protected drop(context: HandlerContext, text: string, err?: unknown): void {
    context.pipeline.logger.debug({ channel: context.channel.id, err }, text)
  }

  /**
   * Passes on what the application reads from a message
   * @param context the connection
   * @param message a request, response, event or disconnect message
   */
  protected deliver(
    context: HandlerContext,
    message: WireMessage,
  ): void | Promise<void> {
    if (message.body instanceof Uint8Array && this.peer.forwards) {
      return context.fireChannelRead(message)
    }

    const envelope = message.envelope()
    if (envelope === null) {
      this.drop(context, 'Message has no body')
      return
    }

    return context.fireChannelRead(envelope)
  }

  /**
   * Why a message can't be sent, or null
   * @param message what the application wrote
   */
  protected refusal(message: WireMessage): string | null {
    return message.channel < 0 || message.channel > 255
      ? 'Channel is out of range'
      : null
  }

  /**
   * What the transport sends for a message, or null
   * @param message what the application wrote
   */
  private unit(message: WireMessage): unknown {
    const reason = this.refusal(message)
    if (reason !== null) throw new Error(reason)

    return this.format.encode(message, this.peer)
  }
}
