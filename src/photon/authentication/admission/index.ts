import type { AuthenticateResponse } from '../../balancing/packet/authenticate/response/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'

/**
 * How an authenticate operation on a Game Server ended
 * @class
 */
export class Admission {
  /**
   * The client's token, or null
   */
  public readonly token: AuthToken | null

  /**
   * What the client is sent
   */
  public readonly response: AuthenticateResponse

  /**
   * @param token the client's token, or null
   * @param response what the client is sent
   */
  private constructor(token: AuthToken | null, response: AuthenticateResponse) {
    this.token = token
    this.response = response
  }

  /**
   * The client is in
   * @param token the client's token
   * @param response what the client is sent
   */
  public static granted(
    token: AuthToken,
    response: AuthenticateResponse,
  ): Admission {
    return new Admission(token, response)
  }

  /**
   * The client stays out
   * @param response what the client is sent
   */
  public static denied(response: AuthenticateResponse): Admission {
    return new Admission(null, response)
  }
}
