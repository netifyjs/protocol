/**
 * The cross domain policy Flash Player wants
 * @class
 */
export class PolicyFile {
  /**
   * The policy XML
   */
  public readonly text: string

  /**
   * @param text the policy XML
   */
  private constructor(text: string) {
    this.text = text
  }

  /**
   * A policy answer
   * @param text the policy XML
   */
  public static of(text: string): PolicyFile {
    return new PolicyFile(text)
  }
}
