import {
  DecoderError,
  DuplexHandlerAdapter,
  EncoderError,
  type HandlerContext,
} from '@netifyjs/netify'

import { EventData } from '../../binary/event/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { Envelope } from '../../envelope/index.ts'
import { Catalogue } from '../catalogue/index.ts'
import { ErrorCode } from '../code/error/index.ts'
import { ErrorMessage } from '../code/message/index.ts'
import { type BalancingFormat, MessageKind } from '../format/contract/index.ts'
import { ParameterReader } from '../format/reader/index.ts'
import { ParameterWriter } from '../format/writer/index.ts'
import { PacketAdapter } from '../packet/adapter/index.ts'
import { ReplyAdapter } from '../packet/reply/index.ts'
import { UnknownResponse } from '../packet/unknown/index.ts'
import type { ServerRoleId } from '../role/index.ts'
import { Travel } from '../travel/index.ts'

/**
 * Turns envelopes into typed packets and typed packets into envelopes
 * @class
 */
export class BalancingCodec extends DuplexHandlerAdapter {
  /**
   * Formats of the server this connection talks to or is
   */
  private readonly catalogue: Catalogue

  /**
   * @param catalogue formats of the server this connection talks to or is
   */
  private constructor(catalogue: Catalogue) {
    super()

    this.catalogue = catalogue
  }

  /**
   * A codec for one kind of server
   * @param role which kind of server the connection talks to or is
   */
  public static of(role: ServerRoleId): BalancingCodec {
    return new BalancingCodec(new Catalogue(role))
  }

  /**
   * A codec over a catalogue that exists already
   * @param catalogue formats of the server this connection talks to or is
   */
  public static over(catalogue: Catalogue): BalancingCodec {
    return new BalancingCodec(catalogue)
  }

  /**
   * Hands on the typed packet inside an envelope
   * @param context the connection
   * @param message an envelope from the message layer
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (!(message instanceof Envelope)) return context.fireChannelRead(message)

    const envelope = message as Envelope
    const inner = envelope.message
    const travel = Travel.from(envelope)
    if (inner instanceof OperationRequest) {
      return this.request(context, inner, travel)
    }

    if (inner instanceof OperationResponse) {
      return this.response(context, inner, travel)
    }

    if (inner instanceof EventData) return this.event(context, inner, travel)

    return context.fireChannelRead(message)
  }

  /**
   * Sends typed packets as envelopes and lets everything else through
   * @param context where the write goes
   * @param message anything heading out
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    let envelope: Envelope | null
    try {
      envelope = this.envelope(message)
    } catch (cause) {
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return context.write(envelope ?? message)
  }

  /**
   * Sends typed packets as envelopes and the rest untouched, without a promise
   * @param context where the write goes
   * @param message anything heading out
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    let envelope: Envelope | null
    try {
      envelope = this.envelope(message)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    context.writeSync(envelope ?? message)

    return true
  }

  /**
   * Hands on a request, or answers what's wrong with it
   * @param context the connection
   * @param request what a client sent
   * @param travel how it came in
   */
  private request(
    context: HandlerContext,
    request: OperationRequest,
    travel: Travel,
  ): void | Promise<void> {
    const format = this.catalogue.request(request.code)
    if (format === null) {
      this.refuse(context, request, travel, ErrorMessage.UNKNOWN_OPERATION_CODE)
      return
    }

    const reader = ParameterReader.request(request)
    const packet = format.read(reader)
    const fault = reader.fault
    if (fault !== null) {
      this.refuse(context, request, travel, fault)
      return
    }

    return context.fireChannelRead(packet.via(travel))
  }

  /**
   * Hands on a response
   * @param context the connection
   * @param response what a server answered
   * @param travel how it came in
   */
  private response(
    context: HandlerContext,
    response: OperationResponse,
    travel: Travel,
  ): Promise<void> {
    const format = this.catalogue.response(response.code)
    if (format === null) {
      return context.fireChannelRead(
        UnknownResponse.of(
          response.code,
          response.returnCode,
          response.debugMessage,
          response.parameters,
        ).via(travel),
      )
    }

    return this.typed(
      context,
      format,
      ParameterReader.response(response),
      travel,
    )
  }

  /**
   * Hands on an event
   * @param context the connection
   * @param event what a server sent
   * @param travel how it came in
   */
  private event(
    context: HandlerContext,
    event: EventData,
    travel: Travel,
  ): Promise<void> {
    return this.typed(
      context,
      this.catalogue.event(event.code),
      ParameterReader.event(event),
      travel,
    )
  }

  /**
   * Hands on what a server sent, or reports what's wrong with it
   * @param context the connection
   * @param format how the message is read
   * @param reader the message's parameters
   * @param travel how it came in
   */
  private typed(
    context: HandlerContext,
    format: BalancingFormat,
    reader: ParameterReader,
    travel: Travel,
  ): Promise<void> {
    const packet = format.read(reader)
    const fault = reader.fault
    if (fault !== null) {
      return context.fireExceptionCaught(new DecoderError(fault))
    }

    return context.fireChannelRead(packet.via(travel))
  }

  /**
   * Answers a request the server can't take
   * @param context the connection
   * @param request what a client sent
   * @param travel how it came in
   * @param message what's wrong with it
   */
  private refuse(
    context: HandlerContext,
    request: OperationRequest,
    travel: Travel,
    message: string,
  ): void {
    context.writeAndFlushSync(
      travel
        .reply()
        .wrap<OperationResponse>(
          OperationResponse.failure(
            request.code,
            ErrorCode.OPERATION_INVALID,
            message,
          ),
        ),
    )
  }

  /**
   * A packet as an envelope, or null
   * @param message anything heading out
   */
  private envelope(message: unknown): Envelope | null {
    if (message instanceof UnknownResponse) {
      return message.travel.wrap<OperationResponse>(
        OperationResponse.of(
          message.code,
          message.returnCode,
          message.debugMessage,
          message.parameters,
        ),
      )
    }

    if (!(message instanceof PacketAdapter)) return null

    const format = this.catalogue.format(message)
    if (format === null) throw new Error('Packet has no format')

    const writer = ParameterWriter.of(format.code)
    format.write(message, writer)

    if (format.kind === MessageKind.REQUEST) {
      return message.travel.wrap<OperationRequest>(
        OperationRequest.of(writer.code, writer.parameters),
      )
    }

    if (message instanceof ReplyAdapter) {
      return message.travel.wrap<OperationResponse>(
        OperationResponse.of(
          writer.code,
          message.returnCode,
          message.debugMessage,
          writer.parameters,
        ),
      )
    }

    return message.travel.wrap<EventData>(
      EventData.of(writer.code, writer.parameters),
    )
  }
}
