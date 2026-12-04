import { DisconnectMessage } from '../../binary/disconnect/index.ts'
import { EventData } from '../../binary/event/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'
import { Envelope, type PhotonMessage } from '../../envelope/index.ts'
import { Delivery, type DeliveryMode } from '../../frame/index.ts'
import type { InitRequest } from '../init/request/index.ts'
import { MessageType, type MessageTypeId } from '../type/index.ts'

/**
 * Anything a message can hold
 */
export type MessageBody =
  InitRequest | PhotonMessage | PhotonValue | Uint8Array | null

/**
 * One message of any type, as both ends of a connection see it
 * @class
 */
export class WireMessage {
  /**
   * What kind of message it is
   */
  public readonly type: MessageTypeId

  /**
   * What it holds
   */
  public readonly body: MessageBody

  /**
   * Whether its body is encrypted on the wire
   */
  public readonly encrypted: boolean

  /**
   * How it's delivered
   */
  public readonly delivery: DeliveryMode

  /**
   * Channel it travels on
   */
  public readonly channel: number

  /**
   * @param type what kind of message it is
   * @param body what it holds
   * @param encrypted whether its body is encrypted on the wire
   * @param delivery how it's delivered
   * @param channel channel it travels on
   */
  private constructor(
    type: MessageTypeId,
    body: MessageBody,
    encrypted: boolean,
    delivery: DeliveryMode,
    channel: number,
  ) {
    this.type = type
    this.body = body
    this.encrypted = encrypted
    this.delivery = delivery
    this.channel = channel
  }

  /**
   * A message of any type
   * @param type what kind of message it is
   * @param body what it holds
   * @param encrypted whether its body is encrypted on the wire
   * @param delivery how it's delivered
   * @param channel channel it travels on
   */
  public static of(
    type: MessageTypeId,
    body: MessageBody,
    encrypted = false,
    delivery: DeliveryMode = Delivery.RELIABLE,
    channel = 0,
  ): WireMessage {
    return new WireMessage(type, body, encrypted, delivery, channel)
  }

  /**
   * A client's introduction
   * @param init how the client introduces itself
   */
  public static init(init: InitRequest): WireMessage {
    return WireMessage.of(MessageType.INIT, init)
  }

  /**
   * The server's welcome
   * @param channel channel the init came in on
   */
  public static initResponse(channel = 0): WireMessage {
    return WireMessage.of(
      MessageType.INIT_RESPONSE,
      null,
      false,
      Delivery.RELIABLE,
      channel,
    )
  }

  /**
   * A request the library sends for itself
   * @param request operation code and parameters
   */
  public static internalRequest(request: OperationRequest): WireMessage {
    return WireMessage.of(MessageType.INTERNAL_REQUEST, request)
  }

  /**
   * The answer to an internal request
   * @param response return code and parameters
   * @param channel channel the request came in on
   */
  public static internalResponse(
    response: OperationResponse,
    channel = 0,
  ): WireMessage {
    return WireMessage.of(
      MessageType.INTERNAL_RESPONSE,
      response,
      false,
      Delivery.RELIABLE,
      channel,
    )
  }

  /**
   * One typed value on its own
   * @param value what to carry
   */
  public static generic(value: PhotonValue): WireMessage {
    return WireMessage.of(MessageType.MESSAGE, value)
  }

  /**
   * Bytes carried as they are
   * @param bytes what to carry
   */
  public static raw(bytes: Uint8Array): WireMessage {
    return WireMessage.of(MessageType.RAW_MESSAGE, bytes)
  }

  /**
   * The message an envelope stands for
   * @param envelope what the application wrote
   */
  public static enveloped(envelope: Envelope): WireMessage {
    return new WireMessage(
      WireMessage.typeOf(envelope.message),
      envelope.message,
      envelope.encrypted,
      envelope.delivery,
      envelope.channel,
    )
  }

  /**
   * The message type an application message travels as
   * @param message what the application wrote
   */
  private static typeOf(message: PhotonMessage): MessageTypeId {
    if (message instanceof OperationRequest) return MessageType.OPERATION
    if (message instanceof EventData) return MessageType.EVENT
    if (message instanceof DisconnectMessage) return MessageType.DISCONNECT

    return MessageType.OPERATION_RESPONSE
  }

  /**
   * The request inside, or null
   */
  public request(): OperationRequest | null {
    return this.body instanceof OperationRequest ? this.body : null
  }

  /**
   * The response inside, or null
   */
  public response(): OperationResponse | null {
    return this.body instanceof OperationResponse ? this.body : null
  }

  /**
   * The envelope the application reads, or null
   */
  public envelope(): Envelope | null {
    const body = this.body
    if (
      this.type === MessageType.INTERNAL_REQUEST ||
      this.type === MessageType.INTERNAL_RESPONSE ||
      !(
        body instanceof OperationRequest ||
        body instanceof OperationResponse ||
        body instanceof EventData ||
        body instanceof DisconnectMessage
      )
    ) {
      return null
    }

    return Envelope.of<PhotonMessage>(
      body,
      this.delivery,
      this.channel,
      this.encrypted,
    )
  }
}
