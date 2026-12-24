/**
 * Notices a client that's sent from shard to shard without end
 * @class
 */
export class MoveMeter {
  /**
   * Moves in a row to follow right away
   */
  private static readonly most: number = 8

  /**
   * Time that makes up for one move in ms
   */
  private static readonly rest: number = 1000

  /**
   * Moves that still count
   */
  private count: number

  /**
   * When they were last counted in ms
   */
  private checked: number

  /**
   * Starts without any moves
   */
  public constructor() {
    this.count = 0
    this.checked = 0
  }

  /**
   * Counts a move, false if it should wait
   * @param now local time in ms
   */
  public take(now: number): boolean {
    this.settle(now)
    if (this.count + 1 > MoveMeter.most) return false

    this.count += 1
    return true
  }

  /**
   * Whether the client is moving more than it should
   * @param now local time in ms
   */
  public isBusy(now: number): boolean {
    this.settle(now)
    return this.count + 1 > MoveMeter.most
  }

  /**
   * Lets old moves go
   * @param now local time in ms
   */
  private settle(now: number): void {
    this.count = Math.max(0, this.count - (now - this.checked) / MoveMeter.rest)
    this.checked = now
  }
}
