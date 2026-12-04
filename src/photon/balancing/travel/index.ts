import { Envelope, type PhotonMessage } from '../../envelope/index.ts'
import { Delivery, type DeliveryMode } from '../../frame/index.ts'

/**
 * The way one packet travels
 * @class
 */
export class Travel {
  /**
   * Reliable on channel 0 in the clear
   */
  private static readonly plain: Travel = new Travel(
    Delivery.RELIABLE,
    0,
    false,
  )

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
   * @param delivery how it's delivered
   * @param channel channel it travels on
   * @param encrypted whether its body is encrypted on the wire
   */
  private constructor(
    delivery: DeliveryMode,
    channel: number,
    encrypted: boolean,
  ) {
    this.delivery = delivery
    this.channel = channel
    this.encrypted = encrypted
  }

  /**
   * Any way of travelling
   * @param delivery how it's delivered
   * @param channel channel it travels on
   * @param encrypted whether its body is encrypted on the wire
   */
  public static of(
    delivery: DeliveryMode,
    channel = 0,
    encrypted = false,
  ): Travel {
    return new Travel(delivery, channel, encrypted)
  }

  /**
   * Must arrive, in order
   * @param channel channel it travels on
   * @param encrypted whether its body is encrypted on the wire
   */
  public static reliable(channel = 0, encrypted = false): Travel {
    if (channel === 0 && !encrypted) return Travel.plain

    return new Travel(Delivery.RELIABLE, channel, encrypted)
  }

  /**
   * May get lost
   * @param channel channel it travels on
   */
  public static unreliable(channel = 0): Travel {
    return new Travel(Delivery.UNRELIABLE, channel, false)
  }

  /**
   * The way an envelope came in
   * @param envelope what the message layer handed up
   */
  public static from(envelope: Envelope): Travel {
    return new Travel(envelope.delivery, envelope.channel, envelope.encrypted)
  }

  /**
   * How the answer to a request travels
   */
  public reply(): Travel {
    return new Travel(Delivery.RELIABLE, this.channel, this.encrypted)
  }

  /**
   * A message ready for the message layer
   * @param message what's inside
   */
  public wrap<M extends PhotonMessage>(message: M): Envelope<M> {
    return Envelope.of<M>(message, this.delivery, this.channel, this.encrypted)
  }
}
