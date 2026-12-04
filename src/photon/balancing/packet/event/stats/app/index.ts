import { Travel } from '../../../../travel/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Player and room counts of the application
 * @class
 */
export class AppStatsEvent extends PacketAdapter {
  /**
   * Players in rooms
   */
  public readonly peerCount: number

  /**
   * Rooms
   */
  public readonly gameCount: number

  /**
   * Players on the Master
   */
  public readonly masterPeerCount: number

  /**
   * @param peerCount players in rooms
   * @param gameCount rooms
   * @param masterPeerCount players on the Master
   */
  private constructor(
    peerCount: number,
    gameCount: number,
    masterPeerCount: number,
  ) {
    super()

    this.peerCount = peerCount
    this.gameCount = gameCount
    this.masterPeerCount = masterPeerCount
  }

  /**
   * Counts that travel unreliably
   * @param peerCount players in rooms
   * @param gameCount rooms
   * @param masterPeerCount players on the Master
   */
  public static of(
    peerCount: number,
    gameCount: number,
    masterPeerCount: number,
  ): AppStatsEvent {
    return new AppStatsEvent(peerCount, gameCount, masterPeerCount).via(
      Travel.unreliable(),
    )
  }
}
