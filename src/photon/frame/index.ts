/**
 * How a message asks to be delivered
 */
export const Delivery = {
  /**
   * May be lost, never out of order
   */
  UNRELIABLE: 0,

  /**
   * Arrives, in order
   */
  RELIABLE: 1,

  /**
   * May be lost or out of order
   */
  UNSEQUENCED: 2,

  /**
   * Arrives, in any order
   */
  RELIABLE_UNSEQUENCED: 3,
} as const

/**
 * One of the delivery modes
 */
export type DeliveryMode = (typeof Delivery)[keyof typeof Delivery]

/**
 * One Photon message as a transport carries it
 * @class
 */
export class Frame {
  /**
   * Channel the message travels on
   */
  public readonly channel: number

  /**
   * How it's delivered
   */
  public readonly delivery: DeliveryMode

  /**
   * The message, from its magic byte on
   */
  public readonly payload: Uint8Array

  /**
   * @param channel channel the message travels on
   * @param delivery how it's delivered
   * @param payload the message, from its magic byte on
   */
  private constructor(
    channel: number,
    delivery: DeliveryMode,
    payload: Uint8Array,
  ) {
    this.channel = channel
    this.delivery = delivery
    this.payload = payload
  }

  /**
   * A message that must arrive
   * @param payload the message, from its magic byte on
   * @param channel channel the message travels on
   */
  public static reliable(payload: Uint8Array, channel = 0): Frame {
    return new Frame(channel, Delivery.RELIABLE, payload)
  }

  /**
   * A message with a delivery mode of its own
   * @param payload the message, from its magic byte on
   * @param delivery how it's delivered
   * @param channel channel the message travels on
   */
  public static of(
    payload: Uint8Array,
    delivery: DeliveryMode,
    channel = 0,
  ): Frame {
    return new Frame(channel, delivery, payload)
  }
}
