/**
 * Tick a world is on
 * @class
 */
export class SyncClock {
  /**
   * Tick that carries the next changes
   */
  public now: number

  /**
   * Starts at the first tick
   */
  public constructor() {
    this.now = 1
  }
}
