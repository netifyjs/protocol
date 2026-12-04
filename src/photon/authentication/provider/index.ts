import type { PhotonValue } from '../../binary/value/index.ts'
import type { AuthenticationResult } from '../result/index.ts'

/**
 * What a client hands over to prove who it is
 */
export type AuthenticationAttempt = {
  /**
   * Provider type the client picked
   */
  readonly type: number

  /**
   * Query string from the client, or null
   */
  readonly parameters: string | null

  /**
   * Body from the client, or null
   */
  readonly data: PhotonValue | null

  /**
   * App id the client sent, or null
   */
  readonly applicationId: string | null

  /**
   * Version the client sent, or null
   */
  readonly applicationVersion: string | null

  /**
   * User id the client asked for, or null
   */
  readonly userId: string | null
}

/**
 * Decides whether a player is who they say
 */
export type AuthenticationProvider = {
  /**
   * Checks what a client handed over
   * @param attempt type, query string and body
   */
  authenticate(attempt: AuthenticationAttempt): Promise<AuthenticationResult>
}
