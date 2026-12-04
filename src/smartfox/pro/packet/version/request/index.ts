/**
 * The first thing a client sends, its API version
 * @class
 */
export class VersionRequest {
  /**
   * Version digits run together, like 166
   */
  public readonly version: number

  /**
   * @param version version digits run together
   */
  private constructor(version: number) {
    this.version = version
  }

  /**
   * A version check
   * @param version version digits run together
   */
  public static of(version = 166): VersionRequest {
    return new VersionRequest(version)
  }
}
