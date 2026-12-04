import type { ObjectRecord, ObjectValue } from '../../../../object/index.ts'

/**
 * An XML object message from a client
 * @class
 */
export class ObjectRequest {
  /**
   * Extension the message is for
   */
  public readonly extension: string

  /**
   * Command within that extension
   */
  public readonly command: string

  /**
   * Room the client sent it from
   */
  public readonly room: number

  /**
   * The parameters
   */
  public readonly data: ObjectRecord | ObjectValue[]

  /**
   * @param extension extension the message is for
   * @param command command within that extension
   * @param room room the client sent it from
   * @param data the parameters
   */
  private constructor(
    extension: string,
    command: string,
    room: number,
    data: ObjectRecord | ObjectValue[],
  ) {
    this.extension = extension
    this.command = command
    this.room = room
    this.data = data
  }

  /**
   * An XML message for an extension
   * @param extension extension the message is for
   * @param command command within that extension
   * @param room room the client sent it from
   * @param data the parameters
   */
  public static of(
    extension: string,
    command: string,
    room: number,
    data: ObjectRecord | ObjectValue[],
  ): ObjectRequest {
    return new ObjectRequest(extension, command, room, data)
  }

  /**
   * What handlers are picked by
   */
  public get route(): string {
    return this.command
  }
}
