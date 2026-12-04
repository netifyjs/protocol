import type { SfsObject } from '../../../data/object/index.ts'

/**
 * Asks to enter a zone
 * @class
 */
export class LoginRequest {
  /**
   * Zone to log in to
   */
  public readonly zone: string

  /**
   * User name, empty for a guest
   */
  public readonly name: string

  /**
   * Password hashed with the session token, or empty
   */
  public readonly password: string

  /**
   * Extra data for the zone's own code, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param zone zone to log in to
   * @param name user name, empty for a guest
   * @param password password hashed with the session token, or empty
   * @param params extra data for the zone's own code, or null
   */
  private constructor(
    zone: string,
    name: string,
    password: string,
    params: SfsObject | null,
  ) {
    this.zone = zone
    this.name = name
    this.password = password
    this.params = params
  }

  /**
   * A login with the password already hashed
   * @param zone zone to log in to
   * @param name user name, empty for a guest
   * @param password password hashed with the session token, or empty
   * @param params extra data for the zone's own code, or null
   */
  public static of(
    zone: string,
    name: string,
    password = '',
    params: SfsObject | null = null,
  ): LoginRequest {
    return new LoginRequest(zone, name, password, params)
  }

  /**
   * A login from a plain password
   * @param zone zone to log in to
   * @param name user name, empty for a guest
   * @param password plain password
   * @param token session token from the handshake
   * @param params extra data for the zone's own code, or null
   */
  public static hashed(
    zone: string,
    name: string,
    password: string,
    token: string,
    params: SfsObject | null = null,
  ): LoginRequest {
    return new LoginRequest(
      zone,
      name,
      LoginRequest.digest(token, password),
      params,
    )
  }

  /**
   * What travels in place of a plain password
   * @param token session token from the handshake
   * @param password plain password
   */
  public static digest(token: string, password: string): string {
    if (password === '') return ''

    return new Bun.CryptoHasher('md5').update(token + password).digest('hex')
  }
}
