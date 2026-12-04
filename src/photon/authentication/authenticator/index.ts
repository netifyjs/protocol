import { CustomAuthenticationType } from '../../balancing/code/authentication/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { AuthenticationFailure } from '../failure/index.ts'
import type {
  AuthenticationAttempt,
  AuthenticationProvider,
} from '../provider/index.ts'
import { AuthenticationResult } from '../result/index.ts'

/**
 * How a server runs custom authentication
 */
export type AuthenticationSettings = {
  /**
   * Whether custom authentication runs at all, false by default
   */
  readonly enabled?: boolean

  /**
   * Whether clients without auth values get in, false by default
   */
  readonly allowAnonymous?: boolean

  /**
   * Providers by the type clients pick
   */
  readonly providers?: Readonly<Record<number, AuthenticationProvider>>
}

/**
 * Sends each login to the provider of its type
 * @class
 */
export class CustomAuthenticator {
  /**
   * Types that never count as anonymous
   */
  private static readonly PLATFORMS: readonly number[] = [
    CustomAuthenticationType.PLAYSTATION_4,
    CustomAuthenticationType.XBOX,
    CustomAuthenticationType.STEAM,
    CustomAuthenticationType.OCULUS,
    CustomAuthenticationType.VIVEPORT,
  ]

  /**
   * Whether custom authentication runs at all
   */
  public readonly enabled: boolean

  /**
   * Whether clients without auth values get in
   */
  private readonly allowAnonymous: boolean

  /**
   * Providers by the type clients pick
   */
  private readonly providers: Map<number, AuthenticationProvider>

  /**
   * @param settings switches and providers
   */
  public constructor(settings: AuthenticationSettings = {}) {
    this.enabled = settings.enabled ?? false
    this.allowAnonymous = settings.allowAnonymous ?? false
    this.providers = new Map<number, AuthenticationProvider>()

    for (const [type, provider] of Object.entries<AuthenticationProvider>(
      settings.providers ?? {},
    )) {
      this.providers.set(Number(type), provider)
    }
  }

  /**
   * Runs one login past its provider
   * @param attempt type, query string and body
   */
  public async authenticate(
    attempt: AuthenticationAttempt,
  ): Promise<AuthenticationResult> {
    const provider = this.providers.get(attempt.type) ?? null
    const blank =
      (attempt.parameters ?? '').trim() === '' && attempt.data === null
    if (
      provider !== null &&
      blank &&
      this.allowAnonymous &&
      CustomAuthenticator.PLATFORMS.includes(attempt.type)
    ) {
      throw new AuthenticationFailure(ErrorMessage.PARAMETER_INVALID)
    }

    const empty = (attempt.parameters ?? '') === '' && attempt.data === null
    if (empty && this.allowAnonymous) return AuthenticationResult.ok()

    if (provider === null) {
      throw new AuthenticationFailure(
        ErrorMessage.AUTHENTICATION_TYPE_NOT_SUPPORTED,
      )
    }

    return provider.authenticate(attempt)
  }
}
