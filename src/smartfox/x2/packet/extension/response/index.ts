import type { SfsObject } from '../../../data/object/index.ts'

/**
 * A message from the game's own code to a client
 * @class
 */
export class ExtensionResponse {
  /**
   * Command name the client listens for
   */
  public readonly command: string

  /**
   * The game's own parameters
   */
  public readonly params: SfsObject

  /**
   * Room it comes from, or null
   */
  public readonly room: number | null

  /**
   * @param command command name the client listens for
   * @param params the game's own parameters
   * @param room room it comes from, or null
   */
  private constructor(command: string, params: SfsObject, room: number | null) {
    this.command = command
    this.params = params
    this.room = room
  }

  /**
   * An extension message for a client
   * @param command command name the client listens for
   * @param params the game's own parameters
   * @param room room it comes from, or null
   */
  public static of(
    command: string,
    params: SfsObject,
    room: number | null = null,
  ): ExtensionResponse {
    return new ExtensionResponse(command, params, room)
  }

  /**
   * What client-side handlers register under
   */
  public get route(): string {
    return this.command
  }
}
