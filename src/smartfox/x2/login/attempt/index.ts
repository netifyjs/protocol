import { SfsObject } from '../../data/object/index.ts'

/**
 * What a client sent to log in, for the game to judge
 * @class
 */
export class LoginAttempt {
  /**
   * Zone the client asked for
   */
  public readonly zone: string

  /**
   * Name the client asked for, empty for a guest
   */
  public readonly name: string

  /**
   * Hash of the session token and password, or empty
   */
  public readonly password: string

  /**
   * Token the handshake gave the session
   */
  public readonly token: string

  /**
   * Whatever else the client attached
   */
  public readonly params: SfsObject

  /**
   * Where the client connected from
   */
  public readonly address: string

  /**
   * @param zone zone the client asked for
   * @param name name the client asked for, empty for a guest
   * @param password hash of the session token and password, or empty
   * @param token token the handshake gave the session
   * @param params whatever else the client attached
   * @param address where the client connected from
   */
  private constructor(
    zone: string,
    name: string,
    password: string,
    token: string,
    params: SfsObject,
    address: string,
  ) {
    this.zone = zone
    this.name = name
    this.password = password
    this.token = token
    this.params = params
    this.address = address
  }

  /**
   * A login attempt
   * @param zone zone the client asked for
   * @param name name the client asked for, empty for a guest
   * @param password hash of the session token and password, or empty
   * @param token token the handshake gave the session
   * @param params whatever else the client attached
   * @param address where the client connected from
   */
  public static of(
    zone: string,
    name: string,
    password: string,
    token: string,
    params: SfsObject | null,
    address: string,
  ): LoginAttempt {
    return new LoginAttempt(
      zone,
      name,
      password,
      token,
      params ?? SfsObject.of(),
      address,
    )
  }

  /**
   * Whether the client knows a password
   * @param secret the real password
   */
  public matches(secret: string): boolean {
    if (secret === '') return this.password === ''

    const hash = new Bun.CryptoHasher('md5')
      .update(this.token + secret)
      .digest('hex')

    return this.password.toLowerCase() === hash
  }
}
