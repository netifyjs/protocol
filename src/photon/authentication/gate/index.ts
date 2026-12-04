import { AttributeKey, type Channel } from '@netifyjs/netify'

import { CustomAuthenticationType } from '../../balancing/code/authentication/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { Grant } from '../../balancing/entity/grant/index.ts'
import type { AuthenticateRequest } from '../../balancing/packet/authenticate/request/index.ts'
import { AuthenticateResponse } from '../../balancing/packet/authenticate/response/index.ts'
import { AuthEvent } from '../../balancing/packet/event/auth/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { ConnectionEncryption } from '../../crypto/connection/index.ts'
import { Refusal } from '../../crypto/refusal/index.ts'
import type { TokenAuthority } from '../../crypto/token/authority/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { TokenVerdict } from '../../crypto/token/verdict/index.ts'
import type { InitRequest } from '../../message/init/request/index.ts'
import type { PhotonPeer } from '../../message/peer/index.ts'
import type { InitGate } from '../../message/server/index.ts'
import { Admission } from '../admission/index.ts'

/**
 * A token pushed out before it runs out
 */
export type Renewal = {
  /**
   * The token with its new expiry
   */
  readonly token: AuthToken

  /**
   * Event that carries it to the client
   */
  readonly event: AuthEvent
}

/**
 * Checks the tokens clients bring to a Master or a Game Server
 * @class
 */
export class TokenGate {
  /**
   * Where a connection keeps the token of its init request
   */
  private static readonly key: AttributeKey<AuthToken> =
    new AttributeKey<AuthToken>('netify:protocol:photon:authentication:token')

  /**
   * Reads the token of an init request for the message layer
   */
  public readonly init: InitGate

  /**
   * Issues and opens tokens, or null
   */
  private readonly authority: TokenAuthority | null

  /**
   * Whether the server also runs custom authentication
   */
  private readonly credentials: boolean

  /**
   * @param authority issues and opens tokens, or null
   * @param credentials whether the server also runs custom authentication
   */
  public constructor(authority: TokenAuthority | null, credentials = false) {
    this.authority = authority
    this.credentials = credentials
    this.init = (
      init: InitRequest,
      peer: PhotonPeer,
    ): ConnectionEncryption | null => this.admit(init, peer)
  }

  /**
   * The token a connection's init request brought, or null
   * @param channel the connection
   */
  public static admitted(channel: Channel): AuthToken | null {
    return channel.attributes.get<AuthToken>(TokenGate.key)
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
   * Checks the token of an authenticate operation
   * @param value what the client sent, or null
   */
  public verify(value: PhotonValue | null): TokenVerdict {
    if (this.authority === null) {
      return TokenVerdict.refused(Refusal.unreadableToken())
    }

    return this.authority.verify(TokenGate.text(value))
  }

  /**
   * The text a client gets for a token, renewed
   * @param token what to seal
   */
  public seal(token: AuthToken): string {
    if (this.authority === null) throw new Error('Token keys are missing')

    return this.authority.seal(token, true)
  }

  /**
   * A renewed token for a client whose token runs out soon, or null
   * @param token what the client holds
   */
  public renewal(token: AuthToken): Renewal | null {
    const authority = this.authority
    if (!authority?.stale(token)) return null

    return this.renew(token)
  }

  /**
   * A renewed token and the event that carries it
   * @param token what the client holds
   */
  public renew(token: AuthToken): Renewal {
    if (this.authority === null) throw new Error('Token keys are missing')

    const renewed = this.authority.renew(token)
    return {
      token: renewed,
      event: AuthEvent.of(
        PhotonValue.string(this.authority.seal(renewed, false)),
      ),
    }
  }

  /**
   * Answers an authenticate operation the way a Game Server does
   * @param request what the client sent
   * @param authenticated whether the connection is in already
   */
  public game(request: AuthenticateRequest, authenticated: boolean): Admission {
    if (authenticated) {
      return Admission.denied(
        AuthenticateResponse.failure(
          ErrorCode.OPERATION_DENIED,
          ErrorMessage.ALREADY_AUTHENTICATED,
        ).to(request),
      )
    }

    const verdict =
      this.credentials || this.tokened(request)
        ? this.verify(request.token)
        : TokenVerdict.refused(Refusal.tokenOnly())
    if (verdict.token === null) {
      return Admission.denied(
        AuthenticateResponse.failure(
          verdict.refusal?.code ?? ErrorCode.INVALID_AUTHENTICATION,
          verdict.refusal?.message ?? null,
        ).to(request),
      )
    }

    return Admission.granted(
      verdict.token,
      AuthenticateResponse.success(Grant.game()).to(request),
    )
  }

  /**
   * Whether a request authenticates by token
   * @param request what the client sent
   */
  public tokened(request: AuthenticateRequest): boolean {
    const type = request.credentials?.authentication?.type ?? null
    const text = TokenGate.text(request.token)

    return (
      type === CustomAuthenticationType.NONE || (text !== null && text !== '')
    )
  }

  /**
   * What the token of an init request sets up, or null
   * @param init how the client introduced itself
   * @param peer the connection
   */
  private admit(
    init: InitRequest,
    peer: PhotonPeer,
  ): ConnectionEncryption | null {
    const value = init.token
    if (value === null) return null
    if (value.text() === null && value.raw() === null) return null

    if (this.authority === null) {
      return ConnectionEncryption.refused(Refusal.unreadableToken())
    }

    const verdict = this.authority.admit(TokenGate.text(value))
    if (verdict.token === null) {
      return ConnectionEncryption.refused(
        verdict.refusal ?? Refusal.unreadableToken(),
      )
    }

    const encryption = peer.encryption(verdict.token.encryptionData)
    if (encryption.refusal === null) {
      peer.channel.attributes.set<AuthToken>(TokenGate.key, verdict.token)
    }

    return encryption
  }
}
