import {
  Hello,
  type Welcome,
} from '../../../session/handshake/packets/index.ts'
import type { BrowserHandshakeOptions } from '../../terms/handshake/index.ts'

/**
 * Validated handshake terms and packet verification
 * @class
 */
export class HandshakeTerms {
  /**
   * Maximum features permitted by the handshake schema
   */
  private static readonly maxFeatures: number = 32

  /**
   * Pattern every handshake feature name must match
   */
  private static readonly featurePattern: RegExp = /^[a-z0-9_.-]{1,32}$/

  /**
   * Lowest offered version
   */
  private readonly oldest: number

  /**
   * Highest offered version
   */
  private readonly newest: number

  /**
   * Set of every offered version
   */
  private readonly versions: ReadonlySet<number>

  /**
   * Offered feature names in order
   */
  private readonly features: readonly string[]

  /**
   * Offered feature names as a set
   */
  private readonly featureSet: ReadonlySet<string>

  /**
   * @param oldest lowest offered version
   * @param newest highest offered version
   * @param versions set of every offered version
   * @param features offered feature names in order
   * @param featureSet offered feature names as a set
   */
  private constructor(
    oldest: number,
    newest: number,
    versions: ReadonlySet<number>,
    features: readonly string[],
    featureSet: ReadonlySet<string>,
  ) {
    this.oldest = oldest
    this.newest = newest
    this.versions = versions
    this.features = features
    this.featureSet = featureSet
  }

  /**
   * Normalises and checks caller handshake options
   * @param options caller handshake configuration
   */
  public static resolve(options: BrowserHandshakeOptions): HandshakeTerms {
    const versions = options.versions
    if (versions.length === 0) throw new Error('Version is invalid')

    let oldest = Number.POSITIVE_INFINITY
    let newest = Number.NEGATIVE_INFINITY
    const allowed = new Set<number>()
    for (const version of versions) {
      if (!Number.isInteger(version) || version < 0 || version > 0xffff) {
        throw new Error('Version is invalid')
      }

      if (version < oldest) oldest = version
      if (version > newest) newest = version
      allowed.add(version)
    }

    if (allowed.size !== newest - oldest + 1) {
      throw new Error('Versions must be contiguous')
    }

    const features = options.features ?? []
    if (features.length > HandshakeTerms.maxFeatures) {
      throw new Error('Too many features')
    }

    const featureSet = new Set<string>(features)
    if (featureSet.size !== features.length) {
      throw new Error('Feature is repeated')
    }

    for (const feature of features) {
      if (!HandshakeTerms.featurePattern.test(feature)) {
        throw new Error('Feature is invalid')
      }
    }

    return new HandshakeTerms(
      oldest,
      newest,
      allowed,
      [...features],
      featureSet,
    )
  }

  /**
   * Builds the outbound Hello packet for these terms
   */
  public hello(): Hello {
    return Hello.of({
      newest: this.newest,
      oldest: this.oldest,
      features: [...this.features],
    })
  }

  /**
   * Why a server Welcome breaks these terms, or null
   * @param welcome decoded Welcome packet
   */
  public refusal(welcome: Welcome): string | null {
    if (!this.versions.has(welcome.version)) return 'Version is unexpected'

    for (const feature of welcome.features) {
      if (!this.featureSet.has(feature)) return 'Feature is unexpected'
    }

    return null
  }
}
