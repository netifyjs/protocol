/* eslint-disable @typescript-eslint/no-extraneous-class */
import { PunLimit } from '../code/index.ts'

/**
 * Takes PUN view ids apart and puts them together
 * @class
 */
export class ViewId {
  /**
   * The id of a view
   * @param creator actor that made it, or 0 for a room object
   * @param subId number from 1 to 999 within that actor
   */
  public static of(creator: number, subId: number): number {
    if (
      !Number.isInteger(subId) ||
      subId < 1 ||
      subId >= PunLimit.MAX_VIEW_IDS
    ) {
      throw new RangeError('Sub id is out of range')
    }

    return creator * PunLimit.MAX_VIEW_IDS + subId
  }

  /**
   * Actor that made a view, or 0 for a room object
   * @param viewId id of the view
   */
  public static creator(viewId: number): number {
    return Math.trunc(viewId / PunLimit.MAX_VIEW_IDS)
  }

  /**
   * Whether a view belongs to the room
   * @param viewId id of the view
   */
  public static roomView(viewId: number): boolean {
    return ViewId.creator(viewId) === 0
  }
}
