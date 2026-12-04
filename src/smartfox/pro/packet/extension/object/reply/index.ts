import type { ObjectRecord } from '../../../../object/index.ts'

/**
 * An XML object message for a client
 * @class
 */
export class ObjectReply {
  /**
   * Room it concerns, -1 for none
   */
  public readonly room: number

  /**
   * The object clients receive
   */
  public readonly data: ObjectRecord

  /**
   * @param room room it concerns
   * @param data the object clients receive
   */
  private constructor(room: number, data: ObjectRecord) {
    this.room = room
    this.data = data
  }

  /**
   * An XML message for a client
   * @param room room it concerns
   * @param data the object clients receive
   */
  public static of(room: number, data: ObjectRecord): ObjectReply {
    return new ObjectReply(room, data)
  }
}
