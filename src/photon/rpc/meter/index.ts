/**
 * Counts the WebRPC calls of one client per second
 * @class
 */
export class CallMeter {
  /**
   * Second the count belongs to
   */
  private second: number

  /**
   * Calls made in that second
   */
  private calls: number

  /**
   * Starts with nothing counted
   */
  public constructor() {
    this.second = 0
    this.calls = 0
  }

  /**
   * Counts one more call and tells how many the second has seen
   * @param now the time in ms
   */
  public count(now: number): number {
    const second = Math.floor(now / 1000)
    if (this.second !== second) {
      this.second = second
      this.calls = 0
    }

    this.calls += 1
    return this.calls
  }

  /**
   * Whether one more call is too many for this second
   * @param now the time in ms
   * @param limit most calls per second, or 0
   */
  public exceeds(now: number, limit: number): boolean {
    return limit > 0 && this.count(now) > limit
  }
}
