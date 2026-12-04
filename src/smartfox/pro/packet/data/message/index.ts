import type { ObjectRecord } from '../../../object/index.ts'

/**
 * An object another user sent
 * @class
 */
export class DataObject {
  /**
   * Room it was sent in
   */
  public readonly room: number

  /**
   * Id of who sent it
   */
  public readonly user: number

  /**
   * The object
   */
  public readonly data: ObjectRecord

  /**
   * @param room room it was sent in
   * @param user id of who sent it
   * @param data the object
   */
  private constructor(room: number, user: number, data: ObjectRecord) {
    this.room = room
    this.user = user
    this.data = data
  }

  /**
   * An object for a client
   * @param room room it was sent in
   * @param user id of who sent it
   * @param data the object
   */
  public static of(room: number, user: number, data: ObjectRecord): DataObject {
    return new DataObject(room, user, data)
  }
}
