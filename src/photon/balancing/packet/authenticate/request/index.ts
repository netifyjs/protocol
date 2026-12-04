import type { PhotonValue } from '../../../../binary/value/index.ts'
import type { Credentials } from '../../../entity/credentials/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks a server to let the client in
 * @class
 */
export class AuthenticateRequest extends PacketAdapter {
  /**
   * The opaque token, or null
   */
  public readonly token: PhotonValue | null

  /**
   * Who the client says it is, or null
   */
  public readonly credentials: Credentials | null

  /**
   * Whether lobby statistics are wanted
   */
  public readonly lobbyStats: boolean

  /**
   * Server side authentication flags, or null
   */
  public readonly flags: number | null

  /**
   * Transport the client uses next, or null
   */
  public readonly expectedProtocol: number | null

  /**
   * @param token the opaque token, or null
   * @param credentials who the client says it is, or null
   * @param lobbyStats whether lobby statistics are wanted
   * @param flags server side authentication flags, or null
   * @param expectedProtocol transport the client uses next, or null
   */
  private constructor(
    token: PhotonValue | null,
    credentials: Credentials | null,
    lobbyStats: boolean,
    flags: number | null,
    expectedProtocol: number | null,
  ) {
    super()

    this.token = token
    this.credentials = credentials
    this.lobbyStats = lobbyStats
    this.flags = flags
    this.expectedProtocol = expectedProtocol
  }

  /**
   * A request with every part given
   * @param token the opaque token, or null
   * @param credentials who the client says it is, or null
   * @param lobbyStats whether lobby statistics are wanted
   * @param flags server side authentication flags, or null
   * @param expectedProtocol transport the client uses next, or null
   */
  public static of(
    token: PhotonValue | null,
    credentials: Credentials | null,
    lobbyStats = false,
    flags: number | null = null,
    expectedProtocol: number | null = null,
  ): AuthenticateRequest {
    return new AuthenticateRequest(
      token,
      credentials,
      lobbyStats,
      flags,
      expectedProtocol,
    )
  }

  /**
   * The short form a client with a token sends
   * @param token what an earlier server handed out
   * @param lobbyStats whether lobby statistics are wanted
   */
  public static token(
    token: PhotonValue,
    lobbyStats = false,
  ): AuthenticateRequest {
    return new AuthenticateRequest(token, null, lobbyStats, null, null)
  }

  /**
   * The full form a client without a token sends
   * @param credentials who the client says it is
   * @param lobbyStats whether lobby statistics are wanted
   */
  public static full(
    credentials: Credentials,
    lobbyStats = false,
  ): AuthenticateRequest {
    return new AuthenticateRequest(null, credentials, lobbyStats, null, null)
  }
}
