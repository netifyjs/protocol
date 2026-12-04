import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a client that a Game Server is going away
 * @class
 */
export class GameServerOfflineEvent extends PacketAdapter {
  /**
   * Time the Game Server has left
   */
  public readonly timeLeft: number

  /**
   * @param timeLeft time the Game Server has left
   */
  private constructor(timeLeft: number) {
    super()

    this.timeLeft = timeLeft
  }

  /**
   * An event about a Game Server going away
   * @param timeLeft time the Game Server has left
   */
  public static of(timeLeft: number): GameServerOfflineEvent {
    return new GameServerOfflineEvent(timeLeft)
  }
}
