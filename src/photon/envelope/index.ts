import type { DisconnectMessage } from '../binary/disconnect/index.ts'
import type { EventData } from '../binary/event/index.ts'
import type { OperationRequest } from '../binary/request/index.ts'
import type { OperationResponse } from '../binary/response/index.ts'
import { Delivery, type DeliveryMode } from '../frame/index.ts'

/**
 * Anything the message layer carries
 */
export type PhotonMessage =
  OperationRequest | OperationResponse | EventData | DisconnectMessage

/**
 * One message with the way it travels
 * @class
 */
export class Envelope<M extends PhotonMessage = PhotonMessage> {
  /**
   * What's inside
   */
  public readonly message: M

  /**
   * Channel it travels on
   */
  public readonly channel: number

  /**
   * How it's delivered
   */
  public readonly delivery: DeliveryMode

  /**
   * Whether its body is encrypted on the wire
   */
  public readonly encrypted: boolean

  /**
   * @param message what's inside
   * @param channel channel it travels on
   * @param delivery how it's delivered
   * @param encrypted whether its body is encrypted on the wire
   */
  private constructor(
    message: M,
    channel: number,
    delivery: DeliveryMode,
    encrypted: boolean,
  ) {
    this.message = message
    this.channel = channel
    this.delivery = delivery
    this.encrypted = encrypted
  }

  /**
   * A message that must arrive, in the clear
   * @param message what's inside
   * @param channel channel it travels on
   */
  public static reliable<M extends PhotonMessage>(
    message: M,
    channel = 0,
  ): Envelope<M> {
    return new Envelope<M>(message, channel, Delivery.RELIABLE, false)
  }

  /**
   * A message with travel options of its own
   * @param message what's inside
   * @param delivery how it's delivered
   * @param channel channel it travels on
   * @param encrypted whether its body is encrypted on the wire
   */
  public static of<M extends PhotonMessage>(
    message: M,
    delivery: DeliveryMode,
    channel = 0,
    encrypted = false,
  ): Envelope<M> {
    return new Envelope<M>(message, channel, delivery, encrypted)
  }
}
