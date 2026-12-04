import { CustomAuthenticationResult } from '../../balancing/code/authentication/index.ts'

/**
 * What a provider knows about a player it let in
 */
export type AuthenticatedFields = {
  /**
   * User id that replaces the client's
   */
  readonly userId?: string | null

  /**
   * Nickname the client is given
   */
  readonly nickname?: string | null

  /**
   * Values the client is shown
   */
  readonly data?: Readonly<Record<string, unknown>> | null

  /**
   * Values kept in the token for the servers
   */
  readonly cookie?: Readonly<Record<string, unknown>> | null

  /**
   * Note for the client's log
   */
  readonly message?: string | null

  /**
   * Clock time the login ends in ms
   */
  readonly expireAt?: number | null
}

/**
 * The answer of a custom authentication provider
 * @class
 */
export class AuthenticationResult {
  /**
   * One of the custom authentication result codes
   */
  public readonly code: number

  /**
   * Note for the client's log, or null
   */
  public readonly message: string | null

  /**
   * User id that replaces the client's, or null
   */
  public readonly userId: string | null

  /**
   * Nickname the client is given, or null
   */
  public readonly nickname: string | null

  /**
   * Values the client is shown, or null
   */
  public readonly data: Readonly<Record<string, unknown>> | null

  /**
   * Values kept in the token for the servers, or null
   */
  public readonly cookie: Readonly<Record<string, unknown>> | null

  /**
   * Clock time the login ends in ms, or null
   */
  public readonly expireAt: number | null

  /**
   * @param code one of the custom authentication result codes
   * @param fields everything else the provider said
   */
  private constructor(code: number, fields: AuthenticatedFields) {
    this.code = code
    this.message = fields.message ?? null
    this.userId = fields.userId ?? null
    this.nickname = fields.nickname ?? null
    this.data = fields.data ?? null
    this.cookie = fields.cookie ?? null
    this.expireAt = fields.expireAt ?? null
  }

  /**
   * The player is let in
   * @param fields what the provider knows about them
   */
  public static ok(fields: AuthenticatedFields = {}): AuthenticationResult {
    return new AuthenticationResult(CustomAuthenticationResult.OK, fields)
  }

  /**
   * The client has to authenticate again with more values
   * @param data values the client is shown
   */
  public static data(
    data: Readonly<Record<string, unknown>> | null,
  ): AuthenticationResult {
    return new AuthenticationResult(CustomAuthenticationResult.DATA, { data })
  }

  /**
   * The player is turned away
   * @param message note for the client's log
   * @param code result code other than data and ok
   */
  public static failed(
    message: string | null = null,
    code: number = CustomAuthenticationResult.FAILED,
  ): AuthenticationResult {
    return new AuthenticationResult(code, { message })
  }

  /**
   * The result in a service's JSON answer
   * @param text body of the answer
   */
  public static parse(text: string): AuthenticationResult {
    const body: unknown = JSON.parse(text)
    if (!AuthenticationResult.record(body)) {
      throw new TypeError('Answer is not an object')
    }

    const code = body['ResultCode']
    if (typeof code !== 'number' || !Number.isFinite(code)) {
      throw new TypeError('ResultCode is missing')
    }

    const expireAt = body['ExpireAt']
    return new AuthenticationResult(Math.round(code), {
      /**
       * Text for the client, or null
       */
      message: AuthenticationResult.text(body['Message']),
      /**
       * User id the service picked, or null
       */
      userId: AuthenticationResult.text(body['UserId']),
      /**
       * Nickname the service picked, or null
       */
      nickname: AuthenticationResult.text(body['Nickname']),
      /**
       * Values sent on to the client, or null
       */
      data: AuthenticationResult.object(body['Data']),
      /**
       * Values kept in the token, or null
       */
      cookie:
        AuthenticationResult.object(body['AuthCookie']) ??
        AuthenticationResult.object(body['Secure']),
      /**
       * Unix seconds the login lasts to, or null
       */
      expireAt: typeof expireAt === 'number' ? expireAt : null,
    })
  }

  /**
   * Whether a JSON value is an object
   * @param value anything JSON can hold
   */
  private static record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  /**
   * A JSON value as text, or null
   * @param value anything JSON can hold
   */
  private static text(value: unknown): string | null {
    return typeof value === 'string' ? value : null
  }

  /**
   * A JSON value as an object, or null
   * @param value anything JSON can hold
   */
  private static object(value: unknown): Record<string, unknown> | null {
    return AuthenticationResult.record(value) ? value : null
  }
}
