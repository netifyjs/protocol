import type { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'
import { Refusal } from '../../crypto/refusal/index.ts'
import type { TokenAuthority } from '../../crypto/token/authority/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { TokenVerdict } from '../../crypto/token/verdict/index.ts'
import type { InitRequest } from '../../message/init/request/index.ts'
import type { PhotonPeer } from '../../message/peer/index.ts'

/**
 * A token pushed out before it runs out
 */
export type Renewal = {
  /**
   * The token with its new expiry
   */
  readonly token: AuthToken

  /**
   * What the client gets for it
   */
  readonly text: string
}

/**
 * Decides who a Game Server lets in
 */
export type Authenticator = {
  /**
   * Checks an authenticate operation
   * @param request what the client sent
   * @param peer the connection
   */
  verify(
    request: AuthenticateRequest,
    peer: PhotonPeer,
  ): TokenVerdict | Promise<TokenVerdict>

  /**
   * Checks the token of an init request, null for an init without one
   * @param init how the client introduced itself
   * @param peer the connection
   */
  admit(
    init: InitRequest,
    peer: PhotonPeer,
  ): TokenVerdict | null | Promise<TokenVerdict | null>

  /**
   * A fresh token for a client whose token runs out soon, or null
   * @param token what the client holds
   */
  renewal(token: AuthToken): Renewal | null

  /**
   * Whether two tokens belong to one login
   * @param first one token
   * @param second another token
   */
  same(first: AuthToken, second: AuthToken): boolean
}

/**
 * Lets in whoever holds a token the Name Server or Master sealed
 * @class
 */
export class TokenAuthenticator implements Authenticator {
  /**
   * Opens and seals the tokens
   */
  private readonly authority: TokenAuthority

  /**
   * Whether the server also runs custom authentication
   */
  private readonly credentials: boolean

  /**
   * @param authority opens and seals the tokens
   * @param credentials whether the server also runs custom authentication
   */
  public constructor(authority: TokenAuthority, credentials = false) {
    this.authority = authority
    this.credentials = credentials
  }

  /**
   * A token value as the text it was sealed to, or null
   * @param value what the client sent, or null
   */
  private static text(value: PhotonValue | null): string | null {
    if (value === null) return null

    const raw = value.raw()
    return raw === null ? value.text() : Buffer.from(raw).toString('base64')
  }

  /**
   * Checks an authenticate operation
   * @param request what the client sent
   */
  public verify(request: AuthenticateRequest): TokenVerdict {
    const text = TokenAuthenticator.text(request.token)
    if ((text === null || text === '') && !this.credentials) {
      return TokenVerdict.refused(Refusal.tokenOnly())
    }

    return this.authority.verify(text)
  }

  /**
   * Checks the token of an init request, null for an init without one
   * @param init how the client introduced itself
   */
  public admit(init: InitRequest): TokenVerdict | null {
    const text = TokenAuthenticator.text(init.token)
    return text === null ? null : this.authority.admit(text)
  }

  /**
   * A fresh token for a client whose token runs out soon, or null
   * @param token what the client holds
   */
  public renewal(token: AuthToken): Renewal | null {
    if (!this.authority.stale(token)) return null

    const renewed = this.authority.renew(token)
    return { token: renewed, text: this.authority.seal(renewed, false) }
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
