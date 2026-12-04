import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a client that the cache moved to another slice
 * @class
 */
export class CacheSliceChangedEvent extends PacketAdapter {
  /**
   * Index of the slice the next cached events belong to
   */
  public readonly sliceIndex: number

  /**
   * Actor that changed the slice, or zero
   */
  public readonly actorNumber: number

  /**
   * @param sliceIndex index of the slice the next cached events belong to
   * @param actorNumber actor that changed the slice, or zero
   */
  private constructor(sliceIndex: number, actorNumber: number) {
    super()

    this.sliceIndex = sliceIndex
    this.actorNumber = actorNumber
  }

  /**
   * An event about a new current slice
   * @param sliceIndex index of the slice the next cached events belong to
   * @param actorNumber actor that changed the slice, or zero
   */
  public static of(
    sliceIndex: number,
    actorNumber = 0,
  ): CacheSliceChangedEvent {
    return new CacheSliceChangedEvent(sliceIndex, actorNumber)
  }
}
