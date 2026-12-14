/**
 * Where rate limit counts live, like this process or Redis
 */
export type LimitStore = {
  /**
   * Counts a packet against a key, true if it's within the limit
   * @param key who or what is counted
   * @param count most units in a window
   * @param window how long a window lasts, in ms
   * @param cost units consumed by this packet, 1 by default
   */
  take(
    key: string,
    count: number,
    window: number,
    cost?: number,
  ): boolean | Promise<boolean>
}
