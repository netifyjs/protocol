import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a queued client which room it got
 * @class
 */
export class MatchEvent extends PacketAdapter {
  /**
   * Address of the Game Server
   */
  public readonly address: string

  /**
   * Name of the room
   */
  public readonly roomName: string

  /**
   * @param address address of the Game Server
   * @param roomName name of the room
   */
  private constructor(address: string, roomName: string) {
    super()

    this.address = address
    this.roomName = roomName
  }

  /**
   * An event about a room that was found
   * @param address address of the Game Server
   * @param roomName name of the room
   */
  public static of(address: string, roomName: string): MatchEvent {
    return new MatchEvent(address, roomName)
  }
}
