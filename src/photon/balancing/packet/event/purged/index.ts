import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a client that a cache slice was thrown away
 * @class
 */
export class CacheSlicePurgedEvent extends PacketAdapter {
  /**
   * Carries nothing
   */
  private constructor() {
    super()
  }

  /**
   * An event without content
   */
  public static of(): CacheSlicePurgedEvent {
    return new CacheSlicePurgedEvent()
  }
}
