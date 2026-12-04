import type { EncryptionData } from '../../data/index.ts'

/**
 * What a server knows about an authenticated client, as its token carries it
 */
export type AuthToken = {
  /**
   * Clock time it stops working in ms
   */
  readonly expireAt: number

  /**
   * Id of the game, or null
   */
  readonly applicationId: string | null

  /**
   * Version of the game, or null
   */
  readonly applicationVersion: string | null

  /**
   * Name of the player, or null
   */
  readonly userId: string | null

  /**
   * Values custom authentication returned, or null
   */
  readonly authCookie: Readonly<Record<string, unknown>> | null

  /**
   * Id shared by every token of one login, or null
   */
  readonly sessionId: string | null

  /**
   * Bit flags the servers pass along
   */
  readonly flags: number

  /**
   * Mode and secrets of a client that authenticated once, or null
   */
  readonly encryptionData: EncryptionData | null

  /**
   * Clock time no renewal may pass in ms, or 0
   */
  readonly finalExpireAt: number

  /**
   * Server that sealed it last, or null
   */
  readonly issuer: string | null

  /**
   * Custom authentication provider, or null
   */
  readonly customAuthProvider: number | null

  /**
   * Whether the Master takes credentials instead of this token
   */
  readonly noTokenAuthOnMaster: boolean
}

/**
 * What a server fills in for a client that logged in
 */
export type TokenClaims = {
  /**
   * Id of the game
   */
  readonly applicationId?: string

  /**
   * Version of the game
   */
  readonly applicationVersion?: string

  /**
   * Name of the player
   */
  readonly userId?: string

  /**
   * Values custom authentication returned
   */
  readonly authCookie?: Readonly<Record<string, unknown>>

  /**
   * Bit flags the servers pass along
   */
  readonly flags?: number

  /**
   * Mode and secrets of a client that authenticates once
   */
  readonly encryptionData?: EncryptionData

  /**
   * Clock time no renewal may pass in ms
   */
  readonly finalExpireAt?: number

  /**
   * Custom authentication provider
   */
  readonly customAuthProvider?: number

  /**
   * Whether the Master takes credentials instead of this token
   */
  readonly noTokenAuthOnMaster?: boolean
}
