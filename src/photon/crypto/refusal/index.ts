import { AuthErrorCode } from '../error/index.ts'

/**
 * Why a client is turned away, as an operation response carries it
 * @class
 */
export class Refusal {
  /**
   * Return code of the response
   */
  public readonly code: number

  /**
   * Debug message of the response
   */
  public readonly message: string

  /**
   * @param code return code of the response
   * @param message debug message of the response
   */
  private constructor(code: number, message: string) {
    this.code = code
    this.message = message
  }

  /**
   * The server can't do the encryption mode a client asked for
   * @param mode number the client sent
   */
  public static unsupportedMode(mode: number): Refusal {
    return new Refusal(
      AuthErrorCode.OPERATION_INVALID,
      `Requested encryption mode is not supported by server. RequestedMode=${String(mode)}`,
    )
  }

  /**
   * Authenticate once arrived without any encryption
   */
  public static insecureChannel(): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_AUTHENTICATION,
      'AuthOnce can not be used over unsecure channel',
    )
  }

  /**
   * No token came with the request
   */
  public static missingToken(): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_AUTHENTICATION,
      'Authentication token is missing',
    )
  }

  /**
   * The token can't be read
   */
  public static unreadableToken(): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_AUTHENTICATION,
      'Authentication token type not supported',
    )
  }

  /**
   * An authenticate operation brought an old token
   */
  public static expiredToken(): Refusal {
    return new Refusal(
      AuthErrorCode.AUTHENTICATION_TOKEN_EXPIRED,
      'Authentication token expired',
    )
  }

  /**
   * An init request brought an old token
   */
  public static expiredInit(): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_AUTHENTICATION,
      'Authentication token expired',
    )
  }

  /**
   * Credentials arrived where only tokens are taken
   */
  public static tokenOnly(): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_AUTHENTICATION,
      'Invalid authentication type. Only Token auth supported by master and gameserver',
    )
  }

  /**
   * The token's encryption data can't be used
   * @param detail what is wrong with it
   */
  public static encryptionData(detail: string): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_ENCRYPTION_PARAMETERS,
      `Encryption data are incomplete. ErrorMsg:${detail}`,
    )
  }

  /**
   * Datagram encryption was asked for on a stream transport
   */
  public static modeMismatch(): Refusal {
    return new Refusal(
      AuthErrorCode.INVALID_ENCRYPTION_PARAMETERS,
      'Udp encryption is used for non Udp protocol',
    )
  }
}
