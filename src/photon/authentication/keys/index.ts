/* eslint-disable @typescript-eslint/no-extraneous-class */
import { hostname } from 'node:os'

import { TokenAuthority } from '../../crypto/token/authority/index.ts'
import { SealedTokenCodec } from '../../crypto/token/sealed/index.ts'

/**
 * Keys and lifetime of the tokens a server deals in
 */
export type TokenSettings = {
  /**
   * Key the tokens are encrypted with, shared by every server
   */
  readonly tokenKey: string

  /**
   * Key the tokens are signed with, shared by every server
   */
  readonly hmacKey: string

  /**
   * Seconds a token lasts, 1800 by default
   */
  readonly lifetime?: number
}

/**
 * Builds the token authority of one server
 * @class
 */
export class TokenKeys {
  /**
   * Prefix of a Name Server's issuer name
   */
  public static readonly NAME: string = 'NS'

  /**
   * Prefix of a Master's issuer name
   */
  public static readonly MASTER: string = 'MS'

  /**
   * Prefix of a Game Server's issuer name
   */
  public static readonly GAME: string = 'GS'

  /**
   * The authority behind a server's settings, or null
   * @param settings keys and lifetime, or null
   * @param role prefix of the issuer name
   * @param clock reads the clock in ms
   */
  public static authority(
    settings: TokenSettings | null,
    role: string,
    clock: () => number = Date.now,
  ): TokenAuthority | null {
    if (settings === null || settings.tokenKey === '') return null

    return new TokenAuthority(
      new SealedTokenCodec(settings.tokenKey, settings.hmacKey),
      `${role}:${hostname()}`,
      settings.lifetime ?? TokenAuthority.LIFETIME,
      clock,
    )
  }
}
