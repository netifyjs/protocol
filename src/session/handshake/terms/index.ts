import type { Role } from '../../../protocol/index.ts'
import { Hello } from '../../../control/hello/index.ts'
import { Refused } from '../../../control/refused/index.ts'
import { Welcome } from '../../../control/welcome/index.ts'
import { returnFeature } from '../../resume/return/index.ts'

/**
 * Versions and features one end speaks
 */
export type HandshakeOptions = {
  /**
   * Newest version it speaks
   */
  readonly version: number

  /**
   * Oldest version it still speaks, the newest by default
   */
  readonly oldest?: number

  /**
   * Optional extras it supports
   */
  readonly features?: readonly string[]
}

/**
 * What one end of a versioned protocol speaks, and how it settles on a version
 * @class
 */
export class Handshake {
  /**
   * Most features one end can offer
   */
  public static readonly maxFeatures: number = 32

  /**
   * Which end this is
   */
  public readonly role: Role

  /**
   * Newest version it speaks
   */
  public readonly newest: number

  /**
   * Oldest version it still speaks
   */
  public readonly oldest: number

  /**
   * Extras it supports
   */
  public readonly features: ReadonlySet<string>

  /**
   * @param role which end this is
   * @param newest newest version it speaks
   * @param oldest oldest version it still speaks
   * @param features extras it supports
   */
  private constructor(
    role: Role,
    newest: number,
    oldest: number,
    features: readonly string[],
  ) {
    this.role = role
    this.newest = newest
    this.oldest = oldest
    this.features = new Set<string>(features)
  }

  /**
   * Terms for one end, checked up front
   * @param role which end this is
   * @param options versions and features it speaks
   */
  public static of(role: Role, options: HandshakeOptions): Handshake {
    const oldest = options.oldest ?? options.version
    const features = options.features ?? []

    const reason = Handshake.refusal(options.version, oldest, features)
    if (reason !== null) throw new Error(reason)

    return new Handshake(role, options.version, oldest, features)
  }

  /**
   * The same terms with one more feature
   * @param feature extra to add
   */
  public with(feature: string): Handshake {
    const features = [...this.features, feature]
    const reason = Handshake.refusal(this.newest, this.oldest, features)
    if (reason !== null) throw new Error(reason)

    return new Handshake(this.role, this.newest, this.oldest, features)
  }

  /**
   * The opening packet a client sends
   */
  public hello(): Hello {
    return Hello.of({
      newest: this.newest,
      oldest: this.oldest,
      features: [...this.features].filter(
        (feature: string): boolean => feature !== returnFeature,
      ),
    })
  }

  /**
   * The server's answer to a client's hello
   * @param hello what the client speaks
   */
  public answer(hello: Hello): Welcome | Refused {
    if (hello.newest < hello.oldest) return this.refused('Hello is invalid')
    if (hello.newest < this.oldest) return this.refused('Version is too old')
    if (hello.oldest > this.newest) return this.refused('Version is too new')

    return Welcome.of({
      version: Math.min(hello.newest, this.newest),
      features: [...new Set<string>(hello.features)].filter(
        (feature: string): boolean => this.features.has(feature),
      ),
    })
  }

  /**
   * Why a client can't take the server's welcome, or null
   * @param welcome what the server picked
   */
  public mismatch(welcome: Welcome): string | null {
    if (welcome.version < this.oldest || welcome.version > this.newest) {
      return 'Version is unexpected'
    }

    for (const feature of welcome.features) {
      if (!this.features.has(feature)) return 'Feature is unexpected'
    }

    return null
  }

  /**
   * A refusal carrying the versions this end speaks
   * @param reason why the client is turned away
   */
  public refused(reason: string): Refused {
    return Refused.of({ reason, oldest: this.oldest, newest: this.newest })
  }

  /**
   * Why these terms can't work, or null
   * @param newest newest version it speaks
   * @param oldest oldest version it still speaks
   * @param features extras it supports
   */
  private static refusal(
    newest: number,
    oldest: number,
    features: readonly string[],
  ): string | null {
    if (!Handshake.version(newest)) return 'Version is invalid'
    if (!Handshake.version(oldest) || oldest > newest) {
      return 'Oldest version is invalid'
    }

    if (features.length > Handshake.maxFeatures) return 'Too many features'
    if (new Set<string>(features).size !== features.length) {
      return 'Feature is repeated'
    }

    for (const feature of features) {
      if (!/^[a-z0-9_.-]{1,32}$/.test(feature)) return 'Feature is invalid'
    }

    return null
  }

  /**
   * Whether a version fits on the wire
   * @param value a version number
   */
  private static version(value: number): boolean {
    return Number.isInteger(value) && value >= 0 && value <= 0xffff
  }
}
