/**
 * Player and room counts of one lobby
 * @class
 */
export class LobbyStat {
  /**
   * Name of the lobby
   */
  public readonly name: string

  /**
   * One of the lobby types
   */
  public readonly type: number

  /**
   * Players in the lobby and in its rooms
   */
  public readonly peerCount: number

  /**
   * Rooms in the lobby
   */
  public readonly gameCount: number

  /**
   * @param name name of the lobby
   * @param type one of the lobby types
   * @param peerCount players in the lobby and in its rooms
   * @param gameCount rooms in the lobby
   */
  private constructor(
    name: string,
    type: number,
    peerCount: number,
    gameCount: number,
  ) {
    this.name = name
    this.type = type
    this.peerCount = peerCount
    this.gameCount = gameCount
  }

  /**
   * Counts for one lobby
   * @param name name of the lobby
   * @param type one of the lobby types
   * @param peerCount players in the lobby and in its rooms
   * @param gameCount rooms in the lobby
   */
  public static of(
    name: string,
    type: number,
    peerCount: number,
    gameCount: number,
  ): LobbyStat {
    return new LobbyStat(name, type, peerCount, gameCount)
  }
}
