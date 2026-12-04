import { TokenGate } from '../../authentication/gate/index.ts'
import type { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import { Refusal } from '../../crypto/refusal/index.ts'
import type { TokenAuthority } from '../../crypto/token/authority/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { TokenVerdict } from '../../crypto/token/verdict/index.ts'
import type { Authenticator, Renewal } from '../../game/authenticator/index.ts'
import type { InitRequest } from '../../message/init/request/index.ts'
import type { PhotonPeer } from '../../message/peer/index.ts'

/**
 * Lets a Game Server check tokens through the gate every server shares
 * @class
 */
export class GateAuthenticator implements Authenticator {
  /**
   * Checks the tokens
   */
  private readonly gate: TokenGate

  /**
   * Compares the logins behind two tokens
   */
  private readonly authority: TokenAuthority

  /**
   * Whether the server also runs custom authentication
   */
  private readonly credentials: boolean

  /**
   * @param gate checks the tokens
   * @param authority compares the logins behind two tokens
   * @param credentials whether the server also runs custom authentication
   */
  public constructor(
    gate: TokenGate,
    authority: TokenAuthority,
    credentials = false,
  ) {
    this.gate = gate
    this.authority = authority
    this.credentials = credentials
  }

  /**
   * Checks an authenticate operation
   * @param request what the client sent
   */
  public verify(request: AuthenticateRequest): TokenVerdict {
    if (!this.credentials && !this.gate.tokened(request)) {
      return TokenVerdict.refused(Refusal.tokenOnly())
    }

    return this.gate.verify(request.token)
  }

  /**
   * Checks the token of an init request, null for an init without one
   * @param init how the client introduced itself
   * @param peer the connection
   */
  public async admit(
    init: InitRequest,
    peer: PhotonPeer,
  ): Promise<TokenVerdict | null> {
    const encryption = await this.gate.init(init, peer)
    if (encryption === null) return null
    if (encryption.refusal !== null) {
      return TokenVerdict.refused(encryption.refusal)
    }

    const token = TokenGate.admitted(peer.channel)
    return token === null
      ? TokenVerdict.refused(Refusal.unreadableToken())
      : TokenVerdict.accepted(token)
  }

  /**
   * A fresh token for a client whose token runs out soon, or null
   * @param token what the client holds
   */
  public renewal(token: AuthToken): Renewal | null {
    const renewal = this.gate.renewal(token)
    const text = renewal?.event.token?.text() ?? null
    if (renewal === null || text === null) return null

    return { token: renewal.token, text }
  }

  /**
   * Whether two tokens belong to one login
   * @param first one token
   * @param second another token
   */
  public same(first: AuthToken, second: AuthToken): boolean {
    return this.authority.sameSession(first, second)
  }
}
