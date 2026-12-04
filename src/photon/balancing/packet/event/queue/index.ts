import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a client where it stands in the matchmaking queue
 * @class
 */
export class QueueStateEvent extends PacketAdapter {
  /**
   * Place in the queue
   */
  public readonly position: number

  /**
   * @param position place in the queue
   */
  private constructor(position: number) {
    super()

    this.position = position
  }

  /**
   * An event about a place in the queue
   * @param position place in the queue
   */
  public static of(position: number): QueueStateEvent {
    return new QueueStateEvent(position)
  }
}
