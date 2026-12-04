import type { SfsError } from '../../error/index.ts'

/**
 * The server's answer to a handshake
 * @class
 */
export class HandshakeResponse {
  /**
   * Token that names the session
   */
  public readonly token: string

  /**
   * Payload size above which messages are compressed
   */
  public readonly compressionThreshold: number

  /**
   * Largest message the server takes
   */
  public readonly maxMessageSize: number

  /**
   * Whether admin passwords travel hashed, or null
   */
  public readonly adminPasswordHashed: boolean | null

  /**
   * Why the handshake failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param token token that names the session
   * @param compressionThreshold payload size above which messages are compressed
   * @param maxMessageSize largest message the server takes
   * @param adminPasswordHashed whether admin passwords travel hashed, or null
   * @param error why the handshake failed, or null
   */
  private constructor(
    token: string,
    compressionThreshold: number,
    maxMessageSize: number,
    adminPasswordHashed: boolean | null,
    error: SfsError | null,
  ) {
    this.token = token
    this.compressionThreshold = compressionThreshold
    this.maxMessageSize = maxMessageSize
    this.adminPasswordHashed = adminPasswordHashed
    this.error = error
  }

  /**
   * A handshake that went through
   * @param token token that names the session
   * @param compressionThreshold payload size above which messages are compressed
   * @param maxMessageSize largest message the server takes
   * @param adminPasswordHashed whether admin passwords travel hashed, or null
   */
  public static success(
    token: string,
    compressionThreshold: number,
    maxMessageSize: number,
    adminPasswordHashed: boolean | null = null,
  ): HandshakeResponse {
    return new HandshakeResponse(
      token,
      compressionThreshold,
      maxMessageSize,
      adminPasswordHashed,
      null,
    )
  }

  /**
   * A handshake the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): HandshakeResponse {
    return new HandshakeResponse('', 0, 0, null, error)
  }
}
