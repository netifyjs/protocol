/**
 * Where warnings and kicks are counted between sessions and servers
 */
export type CounterStore = {
  /**
   * Counts one more and gives the total so far
   * @param key what's being counted
   * @param window how long a count lasts from its first hit in ms
   */
  hit(key: string, window: number): Promise<number>

  /**
   * Starts a count over
   * @param key what was being counted
   */
  clear(key: string): Promise<void>
}
