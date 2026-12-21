import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Verified identifier and rotation nonce extracted from a signed token
 */
export type TokenClaims = {
  /**
   * Verified session identifier
   */
  readonly id: string

  /**
   * Verified rotation nonce
   */
  readonly nonce: string
}

/**
 * Signs and verifies compact HMAC-SHA256 reconnection tokens
 * @class
 */
export class ResumeToken {
  /**
   * Minimum signing secret byte length
   */
  public static readonly minSecretBytes: number = 16

  /**
   * Base64url character length of a 16-byte session identifier or nonce
   */
  private static readonly partLength: number = 22

  /**
   * Base64url character length of an HMAC-SHA256 signature
   */
  private static readonly signatureLength: number = 43

  /**
   * Expected index of the first dot separator in a signed token
   */
  private static readonly firstDotIndex: number = ResumeToken.partLength

  /**
   * Expected index of the second dot separator in a signed token
   */
  private static readonly secondDotIndex: number =
    ResumeToken.partLength * 2 + 1

  /**
   * Expected total character length of a signed token
   */
  private static readonly tokenLength: number =
    ResumeToken.partLength * 2 + 2 + ResumeToken.signatureLength

  /**
   * Encodes string secrets into UTF-8 bytes
   */
  private static readonly encoder: TextEncoder = new TextEncoder()

  /**
   * Secret key bytes for HMAC-SHA256 signatures
   */
  private readonly secret: Uint8Array

  /**
   * @param secret signing key bytes
   */
  public constructor(secret: Uint8Array) {
    this.secret = secret
  }

  /**
   * Copies a caller secret into an isolated byte buffer
   * @param secret raw string or byte key
   */
  public static copySecret(secret: string | Uint8Array): Uint8Array {
    if (typeof secret === 'string') return ResumeToken.encoder.encode(secret)

    return new Uint8Array(secret)
  }

  /**
   * Byte length of a string or binary secret
   * @param secret raw string or byte key
   */
  public static secretLength(secret: string | Uint8Array): number {
    if (typeof secret === 'string') return Buffer.byteLength(secret)

    return secret.length
  }

  /**
   * Generates a 16-byte random base64url session id or rotation nonce
   */
  public static randomPart(): string {
    return randomBytes(16).toString('base64url')
  }

  /**
   * Compares two UTF-8 strings in constant time
   * @param left first string
   * @param right second string
   */
  public static equalStrings(left: string, right: string): boolean {
    const leftBytes = Buffer.from(left, 'utf8')
    const rightBytes = Buffer.from(right, 'utf8')
    if (leftBytes.length !== rightBytes.length) return false

    return timingSafeEqual(leftBytes, rightBytes)
  }

  /**
   * Signs a session identifier and nonce into a compact token
   * @param id session identifier
   * @param nonce active rotation nonce
   */
  public sign(id: string, nonce: string): string {
    const payload = `${id}.${nonce}`
    const signature = createHmac('sha256', this.secret)
      .update(payload)
      .digest('base64url')
    return `${payload}.${signature}`
  }

  /**
   * Parses and verifies a signed token in constant time, or null
   * @param token candidate token string
   */
  public verify(token: string): TokenClaims | null {
    if (token.length !== ResumeToken.tokenLength) return null

    const firstDot = token.indexOf('.')
    if (firstDot !== ResumeToken.firstDotIndex) return null

    const secondDot = token.indexOf('.', firstDot + 1)
    if (secondDot !== ResumeToken.secondDotIndex) return null
    if (token.includes('.', secondDot + 1)) return null

    const id = token.slice(0, firstDot)
    const nonce = token.slice(firstDot + 1, secondDot)
    const signature = token.slice(secondDot + 1)
    const expected = createHmac('sha256', this.secret)
      .update(token.slice(0, secondDot))
      .digest()
    const provided = Buffer.from(signature, 'base64url')
    if (
      provided.length !== expected.length ||
      provided.toString('base64url') !== signature ||
      !timingSafeEqual(provided, expected)
    ) {
      return null
    }

    return {
      /**
       * Verified session identifier
       */
      id,
      /**
       * Verified rotation nonce
       */
      nonce,
    }
  }
}
