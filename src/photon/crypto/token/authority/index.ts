import { randomUUID } from 'node:crypto'

import { Refusal } from '../../refusal/index.ts'
import type { TokenCodec } from '../codec/index.ts'
import type { AuthToken, TokenClaims } from '../record/index.ts'
import { TokenVerdict } from '../verdict/index.ts'

/**
 * Issues, renews and checks the tokens of one server
 * @class
 */
export class TokenAuthority {
  /**
   * Seconds a token lasts by default
   */
  public static readonly LIFETIME: number = 1800

  /**
   * Seals and opens the text form
   */
  private readonly codec: TokenCodec

  /**
   * Name written into every token sealed here
   */
  private readonly issuer: string

  /**
   * Seconds a token lasts
   */
  private readonly lifetime: number

  /**
   * Reads the clock in ms
   */
  private readonly clock: () => number

  /**
   * @param codec seals and opens the text form
   * @param issuer name written into every token sealed here
   * @param lifetime seconds a token lasts
   * @param clock reads the clock in ms
   */
  public constructor(
    codec: TokenCodec,
    issuer: string,
    lifetime: number = TokenAuthority.LIFETIME,
    clock: () => number = Date.now,
  ) {
    this.codec = codec
    this.issuer = issuer
    this.lifetime = lifetime
    this.clock = clock
  }

  /**
   * A new token with a fresh session and expiry
   * @param claims what is known about the client
   */
  public issue(claims: TokenClaims): AuthToken {
    const now = this.clock()

    return {
      expireAt: now + this.lifetime * 1000,
      applicationId: claims.applicationId ?? null,
      applicationVersion: claims.applicationVersion ?? null,
      userId: claims.userId ?? null,
      authCookie: claims.authCookie ?? null,
      sessionId: `${randomUUID()}_${new Date(now).toISOString()}`,
      flags: claims.flags ?? 0,
      encryptionData: claims.encryptionData ?? null,
      finalExpireAt: claims.finalExpireAt ?? 0,
      issuer: this.issuer,
      customAuthProvider: claims.customAuthProvider ?? null,
      noTokenAuthOnMaster: claims.noTokenAuthOnMaster ?? false,
    }
  }

  /**
   * The same token with its expiry pushed out
   * @param token what to renew
   */
  public renew(token: AuthToken): AuthToken {
    const next = this.clock() + this.lifetime * 1000
    const capped =
      token.finalExpireAt !== 0 && next > token.finalExpireAt
        ? token.finalExpireAt
        : next

    return { ...token, expireAt: capped }
  }

  /**
   * The text a client gets for a token
   * @param token what to seal
   * @param renew whether the expiry is pushed out first
   */
  public seal(token: AuthToken, renew: boolean): string {
    const current = renew ? this.renew(token) : token

    return this.codec.seal({ ...current, issuer: this.issuer })
  }

  /**
   * Checks the token of an authenticate operation
   * @param text what the client sent, or null
   */
  public verify(text: string | null): TokenVerdict {
    return this.check(text, Refusal.expiredToken())
  }

  /**
   * Checks the token of an init request
   * @param text what the client sent, or null
   */
  public admit(text: string | null): TokenVerdict {
    return this.check(text, Refusal.expiredInit())
  }

  /**
   * Whether a Game Server should send the client a renewed token
   * @param token what the client holds
   */
  public stale(token: AuthToken): boolean {
    const now = this.clock()
    if (token.finalExpireAt !== 0 && token.finalExpireAt >= now) return false

    return token.expireAt - now <= (this.lifetime * 1000) / 3
  }

  /**
   * Whether two tokens belong to one login
   * @param first one token
   * @param second another token
   */
  public sameSession(first: AuthToken, second: AuthToken): boolean {
    return (
      first.userId === second.userId && first.sessionId === second.sessionId
    )
  }

  /**
   * Opens a token and looks at its expiry
   * @param text what the client sent, or null
   * @param expired refusal for a token past its expiry
   */
  private check(text: string | null, expired: Refusal): TokenVerdict {
    if (text === null || text === '') {
      return TokenVerdict.refused(Refusal.missingToken())
    }

    const token = this.codec.open(text)
    if (token === null) return TokenVerdict.refused(Refusal.unreadableToken())
    if (token.expireAt < this.clock()) return TokenVerdict.refused(expired)

    return TokenVerdict.accepted(token)
  }
}
