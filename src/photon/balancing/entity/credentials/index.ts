import type { CustomAuthentication } from '../authentication/index.ts'

/**
 * Who a client says it is in a full authenticate
 * @class
 */
export class Credentials {
  /**
   * Id of the game, or null
   */
  public readonly applicationId: string | null

  /**
   * Version of the game, or null
   */
  public readonly appVersion: string | null

  /**
   * Region code, or null
   */
  public readonly region: string | null

  /**
   * User id the client picked, or null
   */
  public readonly userId: string | null

  /**
   * Values for an authentication provider, or null
   */
  public readonly authentication: CustomAuthentication | null

  /**
   * @param applicationId id of the game, or null
   * @param appVersion version of the game, or null
   * @param region region code, or null
   * @param userId user id the client picked, or null
   * @param authentication values for an authentication provider, or null
   */
  private constructor(
    applicationId: string | null,
    appVersion: string | null,
    region: string | null,
    userId: string | null,
    authentication: CustomAuthentication | null,
  ) {
    this.applicationId = applicationId
    this.appVersion = appVersion
    this.region = region
    this.userId = userId
    this.authentication = authentication
  }

  /**
   * Credentials for one game
   * @param applicationId id of the game, or null
   * @param appVersion version of the game, or null
   * @param region region code, or null
   * @param userId user id the client picked, or null
   * @param authentication values for an authentication provider, or null
   */
  public static of(
    applicationId: string | null,
    appVersion: string | null,
    region: string | null = null,
    userId: string | null = null,
    authentication: CustomAuthentication | null = null,
  ): Credentials {
    return new Credentials(
      applicationId,
      appVersion,
      region,
      userId,
      authentication,
    )
  }
}
