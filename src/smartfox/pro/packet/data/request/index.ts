import type { ObjectRecord } from '../../../object/index.ts'

/**
 * A client sending an object to its room
 * @class
 */
export class DataObjectRequest {
  /**
   * Room it goes to
   */
  public readonly room: number

  /**
   * The object
   */
  public readonly data: ObjectRecord

  /**
   * @param room room it goes to
   * @param data the object
   */
  private constructor(room: number, data: ObjectRecord) {
    this.room = room
    this.data = data
  }

  /**
   * An object for the room
   * @param room room it goes to
   * @param data the object
   */
  public static of(room: number, data: ObjectRecord): DataObjectRequest {
    return new DataObjectRequest(room, data)
  }
}
