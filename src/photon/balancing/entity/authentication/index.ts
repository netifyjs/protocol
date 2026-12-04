import type { PhotonValue } from '../../../binary/value/index.ts'

/**
 * What a client hands to an authentication provider
 * @class
 */
export class CustomAuthentication {
  /**
   * One of the authentication providers
   */
  public readonly type: number

  /**
   * Query string for the provider, or null
   */
  public readonly parameters: string | null

  /**
   * Body for the provider, or null
   */
  public readonly data: PhotonValue | null

  /**
   * @param type one of the authentication providers
   * @param parameters query string for the provider, or null
   * @param data body for the provider, or null
   */
  private constructor(
    type: number,
    parameters: string | null,
    data: PhotonValue | null,
  ) {
    this.type = type
    this.parameters = parameters
    this.data = data
  }

  /**
   * Values for one provider
   * @param type one of the authentication providers
   * @param parameters query string for the provider, or null
   * @param data body for the provider, or null
   */
  public static of(
    type: number,
    parameters: string | null = null,
    data: PhotonValue | null = null,
  ): CustomAuthentication {
    return new CustomAuthentication(type, parameters, data)
  }
}
