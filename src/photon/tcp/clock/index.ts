/**
 * Tells the time a server stamps its ping answers with
 * @class
 */
export class ServerClock {
  /**
   * Milliseconds as a signed 32-bit number
   */
  public now(): number {
    return Date.now() | 0
  }
}
