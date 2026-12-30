import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Signs stored sessions, and refuses any that were changed
 * @class
 */
export class SessionSigner {
  /**
   * Fewest bytes in a secret
   */
  private static readonly least: number = 16

  /**
   * Bytes in a signature
   */
  private static readonly size: number = 32

  /**
   * Bytes in front of the session
   */
  private static readonly head: number = SessionSigner.size + 8

  /**
   * Milliseconds the clocks of two machines may differ
   */
  private static readonly drift: number = 60_000

  /**
   * What every server was given
   */
  private readonly secret: string | Uint8Array

  /**
   * @param secret what every server was given
   */
  private constructor(secret: string | Uint8Array) {
    this.secret = secret
  }

  /**
   * Checks the secret, or returns null without one
   * @param secret what every server was given
   */
  public static of(
    secret: string | Uint8Array | undefined,
  ): SessionSigner | null {
    if (secret === undefined) return null
    if (Buffer.byteLength(secret) < SessionSigner.least) {
      throw new Error('Secret is too short')
    }

    return new SessionSigner(secret)
  }

  /**
   * Puts a signature in front of a session
   * @param key name it's kept under
   * @param bytes the session
   * @param timeout how long it's good for in ms
   */
  public sign(key: string, bytes: Uint8Array, timeout: number): Uint8Array {
    const { size, head } = SessionSigner
    const signed = Buffer.allocUnsafeSlow(head + bytes.length)
    signed.writeDoubleBE(Date.now() + timeout, size)
    signed.set(bytes, head)
    signed.set(this.digest(key, signed.subarray(size)))
    return signed
  }

  /**
   * Checks a session and takes the signature off, or null once it's too old
   * @param key name it was kept under
   * @param signed the session with its signature
   */
  public open(key: string, signed: Uint8Array): Uint8Array | null {
    const { size, head, drift } = SessionSigner
    const body = Buffer.from(signed.buffer, signed.byteOffset, signed.length)
    const isGenuine =
      body.length >= head &&
      timingSafeEqual(
        body.subarray(0, size),
        this.digest(key, body.subarray(size)),
      )
    if (!isGenuine) throw new Error('Session signature does not match')

    const until = body.readDoubleBE(size)
    return Date.now() <= until + drift ? body.subarray(head) : null
  }

  /**
   * Signature over a session, its name and its deadline
   * @param key name it's kept under
   * @param body everything behind the signature
   */
  private digest(key: string, body: Uint8Array): Buffer {
    return createHmac('sha256', this.secret)
      .update(`netify:session:${String(key.length)}:${key}:`)
      .update(body)
      .digest()
  }
}
