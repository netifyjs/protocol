import type { PhotonValue } from '../../../../binary/value/index.ts'
import type { Credentials } from '../../../entity/credentials/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks a Name Server to let the client in and set up encryption
 * @class
 */
export class AuthenticateOnceRequest extends PacketAdapter {
  /**
   * Transport the client uses next
   */
  public readonly expectedProtocol: number

  /**
   * Encryption mode the client asks for
   */
  public readonly encryptionMode: number

  /**
   * Who the client says it is, or null
   */
  public readonly credentials: Credentials | null

  /**
   * The opaque token, or null
   */
  public readonly token: PhotonValue | null

  /**
   * @param expectedProtocol transport the client uses next
   * @param encryptionMode encryption mode the client asks for
   * @param credentials who the client says it is, or null
   * @param token the opaque token, or null
   */
  private constructor(
    expectedProtocol: number,
    encryptionMode: number,
    credentials: Credentials | null,
    token: PhotonValue | null,
  ) {
    super()

    this.expectedProtocol = expectedProtocol
    this.encryptionMode = encryptionMode
    this.credentials = credentials
    this.token = token
  }

  /**
   * A request for one transport and encryption mode
   * @param expectedProtocol transport the client uses next
   * @param encryptionMode encryption mode the client asks for
   * @param credentials who the client says it is, or null
   * @param token the opaque token, or null
   */
  public static of(
    expectedProtocol: number,
    encryptionMode: number,
    credentials: Credentials | null,
    token: PhotonValue | null = null,
  ): AuthenticateOnceRequest {
    return new AuthenticateOnceRequest(
      expectedProtocol,
      encryptionMode,
      credentials,
      token,
    )
  }
}
