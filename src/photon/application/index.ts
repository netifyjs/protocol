import { ErrorMessage } from '../balancing/code/message/index.ts'

/**
 * One game a server lets in
 */
export type ApplicationConfig = {
  /**
   * App id clients send
   */
  readonly id: string

  /**
   * Versions let in, any if left out
   */
  readonly versions?: readonly string[]
}

/**
 * Which games a server lets in
 */
export type ApplicationsConfig = {
  /**
   * Whether every app id is welcome, true by default
   */
  readonly any?: boolean

  /**
   * Games let in by name
   */
  readonly known?: readonly ApplicationConfig[]
}

/**
 * Checks the app id and version a client presents
 * @class
 */
export class Applications {
  /**
   * Whether every app id is welcome
   */
  public readonly any: boolean

  /**
   * Versions let in by app id, null for any
   */
  private readonly known: Map<string, readonly string[] | null>

  /**
   * @param config which games are let in
   */
  public constructor(config: ApplicationsConfig = {}) {
    this.any = config.any ?? true
    this.known = new Map<string, readonly string[] | null>()

    for (const application of config.known ?? []) {
      this.known.set(application.id, application.versions ?? null)
    }
  }

  /**
   * What's wrong with an app id and version, or null
   * @param id app id the client sent, or null
   * @param version version the client sent, or null
   */
  public fault(id: string | null, version: string | null): string | null {
    if (this.any) return null
    if (id === null) return ErrorMessage.APP_ID_MISSING
    if (id === '') return ErrorMessage.EMPTY_APP_ID

    const versions = this.known.get(id)
    if (versions === undefined) return ErrorMessage.INVALID_APP_ID
    if (versions === null) return null

    return versions.includes(version ?? '') ? null : ErrorMessage.INVALID_APP_ID
  }
}
