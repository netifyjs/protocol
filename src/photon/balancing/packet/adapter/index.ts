import { Travel } from '../../travel/index.ts'

/**
 * Anything the codec reads or writes
 */
export type Packet = {
  /**
   * How it came in, or how it goes out
   */
  readonly travel: Travel
}

/**
 * Keeps the travel options every packet has
 * @class
 */
export abstract class PacketAdapter implements Packet {
  /**
   * How it came in, or how it goes out
   */
  public travel: Travel

  /**
   * Starts reliable on channel 0, in the clear
   */
  protected constructor() {
    this.travel = Travel.reliable()
  }

  /**
   * Picks how the packet goes out
   * @param travel channel, delivery and encryption
   */
  public via(travel: Travel): this {
    this.travel = travel

    return this
  }
}
