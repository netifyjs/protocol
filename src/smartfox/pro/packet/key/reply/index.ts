/**
 * A one-off key for this connection
 * @class
 */
export class RandomKey {
  /**
   * The key
   */
  public readonly key: string

  /**
   * @param key the key
   */
  private constructor(key: string) {
    this.key = key
  }

  /**
   * A key for the client
   * @param key the key
   */
  public static of(key: string): RandomKey {
    return new RandomKey(key)
  }
}
