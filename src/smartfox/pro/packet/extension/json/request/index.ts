/**
 * A JSON message from a client
 * @class
 */
export class JsonRequest {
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
   * The parameters object
   */
  public readonly data: unknown

  /**
   * @param extension extension the message is for
   * @param command command within that extension
   * @param room room the client sent it from
   * @param data the parameters object
   */
  private constructor(
    extension: string,
    command: string,
    room: number,
    data: unknown,
  ) {
    this.extension = extension
    this.command = command
    this.room = room
    this.data = data
  }

  /**
   * A JSON message for an extension
   * @param extension extension the message is for
   * @param command command within that extension
   * @param room room the client sent it from
   * @param data the parameters object
   */
  public static of(
    extension: string,
    command: string,
    room: number,
    data: unknown,
  ): JsonRequest {
    return new JsonRequest(extension, command, room, data)
  }

  /**
   * What handlers are picked by
   */
  public get route(): string {
    return this.command
  }
}
