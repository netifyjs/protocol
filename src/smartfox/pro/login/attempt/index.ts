/**
 * One login as the server received it
 * @class
 */
export class LoginAttempt {
  /**
   * Zone the client asked for
   */
  public readonly zone: string

  /**
   * Name the client typed
   */
  public readonly name: string

  /**
   * Password or hash the client sent
   */
  public readonly password: string

  /**
   * Random key the client asked for earlier, or null
   */
  public readonly key: string | null

  /**
   * Where the client connected from
   */
  public readonly address: string

  /**
   * @param zone zone the client asked for
   * @param name name the client typed
   * @param password password or hash the client sent
   * @param key random key the client asked for earlier, or null
   * @param address where the client connected from
   */
  private constructor(
    zone: string,
    name: string,
    password: string,
    key: string | null,
    address: string,
  ) {
    this.zone = zone
    this.name = name
    this.password = password
    this.key = key
    this.address = address
  }

  /**
   * A login to judge
   * @param zone zone the client asked for
   * @param name name the client typed
   * @param password password or hash the client sent
   * @param key random key the client asked for earlier, or null
   * @param address where the client connected from
   */
  public static of(
    zone: string,
    name: string,
    password: string,
    key: string | null,
    address: string,
  ): LoginAttempt {
    return new LoginAttempt(zone, name, password, key, address)
  }

  /**
   * Whether the client knows a password, plain or hashed with its key
   * @param secret the real password
   */
  public matches(secret: string): boolean {
    if (this.key === null) return this.password === secret

    const hash = new Bun.CryptoHasher('md5')
      .update(this.key + secret)
      .digest('hex')

    return this.password === hash
  }
}
