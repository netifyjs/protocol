/**
 * A separator delimited message from a client
 * @class
 */
export class RawRequest {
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
   * Everything after the room id
   */
  public readonly parameters: readonly string[]

  /**
   * @param extension extension the message is for
   * @param command command within that extension
   * @param room room the client sent it from
   * @param parameters everything after the room id
   */
  private constructor(
    extension: string,
    command: string,
    room: number,
    parameters: readonly string[],
  ) {
    this.extension = extension
    this.command = command
    this.room = room
    this.parameters = parameters
  }

  /**
   * A raw message for an extension
   * @param extension extension the message is for
   * @param command command within that extension
   * @param room room the client sent it from
   * @param parameters everything after the room id
   */
  public static of(
    extension: string,
    command: string,
    room: number,
    parameters: readonly string[],
  ): RawRequest {
    return new RawRequest(extension, command, room, parameters)
  }

  /**
   * What handlers are picked by
   */
  public get route(): string {
    return this.command
  }
}
