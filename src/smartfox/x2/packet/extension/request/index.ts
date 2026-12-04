import type { SfsObject } from '../../../data/object/index.ts'

/**
 * A message for the game's own code
 * @class
 */
export class ExtensionRequest {
  /**
   * Command name the client picked
   */
  public readonly command: string

  /**
   * The game's own parameters
   */
  public readonly params: SfsObject

  /**
   * Room it's aimed at, -1 for the zone
   */
  public readonly room: number

  /**
   * Whether it arrived as a datagram
   */
  public readonly udp: boolean

  /**
   * Counter of the datagram it arrived in, or null
   */
  public readonly packetId: bigint | null

  /**
   * @param command command name the client picked
   * @param params the game's own parameters
   * @param room room it's aimed at, -1 for the zone
   * @param packetId counter of the datagram it arrived in, or null
   */
  private constructor(
    command: string,
    params: SfsObject,
    room: number,
    packetId: bigint | null,
  ) {
    this.command = command
    this.params = params
    this.room = room
    this.udp = packetId !== null
    this.packetId = packetId
  }

  /**
   * An extension message
   * @param command command name the client picked
   * @param params the game's own parameters
   * @param room room it's aimed at, -1 for the zone
   * @param packetId counter of the datagram it arrived in, or null
   */
  public static of(
    command: string,
    params: SfsObject,
    room = -1,
    packetId: bigint | null = null,
  ): ExtensionRequest {
    return new ExtensionRequest(command, params, room, packetId)
  }

  /**
   * What handlers register under
   */
  public get route(): string {
    return this.command
  }
}
