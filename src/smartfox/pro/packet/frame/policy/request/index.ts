/**
 * Flash Player asking whether it may connect
 * @class
 */
export class PolicyRequest {
  /**
   * The request as it arrived
   */
  public readonly text: string

  /**
   * @param text the request as it arrived
   */
  private constructor(text: string) {
    this.text = text
  }

  /**
   * A policy request
   * @param text the request as it arrived
   */
  public static of(text: string): PolicyRequest {
    return new PolicyRequest(text)
  }
}
