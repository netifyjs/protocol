import type { Refusal } from '../../refusal/index.ts'
import type { AuthToken } from '../record/index.ts'

/**
 * Outcome of checking a token a client presented
 * @class
 */
export class TokenVerdict {
  /**
   * The token, or null
   */
  public readonly token: AuthToken | null

  /**
   * Why it was turned down, or null
   */
  public readonly refusal: Refusal | null

  /**
   * @param token the token, or null
   * @param refusal why it was turned down, or null
   */
  private constructor(token: AuthToken | null, refusal: Refusal | null) {
    this.token = token
    this.refusal = refusal
  }

  /**
   * The token is good
   * @param token what the client presented
   */
  public static accepted(token: AuthToken): TokenVerdict {
    return new TokenVerdict(token, null)
  }

  /**
   * The token is no good
   * @param refusal code and message for the response
   */
  public static refused(refusal: Refusal): TokenVerdict {
    return new TokenVerdict(null, refusal)
  }
}
