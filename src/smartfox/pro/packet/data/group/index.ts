import type { ObjectRecord } from '../../../object/index.ts'

/**
 * A client sending an object to chosen users
 * @class
 */
export class DataObjectGroupRequest {
  /**
   * Room the sender is in
   */
  public readonly room: number

  /**
   * The object
   */
  public readonly data: ObjectRecord

  /**
   * Ids of who gets it
   */
  public readonly recipients: readonly number[]

  /**
   * @param room room the sender is in
   * @param data the object
   * @param recipients ids of who gets it
   */
  private constructor(
    room: number,
    data: ObjectRecord,
    recipients: readonly number[],
  ) {
    this.room = room
    this.data = data
    this.recipients = recipients
  }

  /**
   * An object for chosen users
   * @param room room the sender is in
   * @param data the object
   * @param recipients ids of who gets it
   */
  public static of(
    room: number,
    data: ObjectRecord,
    recipients: readonly number[],
  ): DataObjectGroupRequest {
    return new DataObjectGroupRequest(room, data, recipients)
  }
}
