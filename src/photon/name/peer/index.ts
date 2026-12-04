/**
 * What a Name Server remembers about one connection
 * @class
 */
export class NamePeer {
  /**
   * Whether the client ever sent an authenticate once operation
   */
  public onceUsed: boolean

  /**
   * Hangs up after a failed login, or null
   */
  public hangUp: Timer | null

  /**
   * Starts fresh
   */
  public constructor() {
    this.onceUsed = false
    this.hangUp = null
  }
}
