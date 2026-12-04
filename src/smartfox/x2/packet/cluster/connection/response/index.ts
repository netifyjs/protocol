/**
 * Sends a client on to the game node holding its room
 * @class
 */
export class GameServerConnectionRequired {
  /**
   * Address of the game node
   */
  public readonly host: string

  /**
   * Port of the game node
   */
  public readonly port: number

  /**
   * Zone to log into there
   */
  public readonly zone: string

  /**
   * One-off password for that login
   */
  public readonly token: string

  /**
   * @param host address of the game node
   * @param port port of the game node
   * @param zone zone to log into there
   * @param token one-off password for that login
   */
  private constructor(host: string, port: number, zone: string, token: string) {
    this.host = host
    this.port = port
    this.zone = zone
    this.token = token
  }

  /**
   * Directions to a game node
   * @param host address of the game node
   * @param port port of the game node
   * @param zone zone to log into there
   * @param token one-off password for that login
   */
  public static of(
    host: string,
    port: number,
    zone: string,
    token: string,
  ): GameServerConnectionRequired {
    return new GameServerConnectionRequired(host, port, zone, token)
  }
}
