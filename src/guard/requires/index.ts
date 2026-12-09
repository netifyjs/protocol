import type { Session } from '../../dispatch/session/index.ts'
import { Guards, type Guard, type GuardDecorator } from '../table/index.ts'

/**
 * Version or feature terms a route demands before running
 */
export type RequiresOptions = {
  /**
   * Minimum negotiated protocol version
   */
  readonly version?: number

  /**
   * Single negotiated feature required by the route
   */
  readonly feature?: string

  /**
   * Negotiated features required by the route
   */
  readonly features?: readonly string[]

  /**
   * Custom refusal reason passed to Blocked
   */
  readonly reason?: string
}

/**
 * Builds version and feature guards for routes and handler classes
 * @class
 */
class Requirement {
  /**
   * Default refusal reason for an old or unnegotiated version
   */
  private static readonly versionReason: string = 'Version is too old'

  /**
   * Default refusal reason for an unsupported feature
   */
  private static readonly featureReason: string = 'Feature is missing'

  /**
   * Validates requirement options and builds the guard check
   * @param options version and feature requirements
   */
  public static check(options: RequiresOptions): Guard {
    const features = Requirement.collectFeatures(options)
    const refusal = Requirement.refusal(options, features)
    if (refusal !== null) throw new Error(refusal)

    const minVersion = options.version
    const versionReason = options.reason ?? Requirement.versionReason
    const featureReason = options.reason ?? Requirement.featureReason

    if (minVersion !== undefined && features.length === 0) {
      return (session: Session): string | null =>
        session.version === null || session.version < minVersion
          ? versionReason
          : null
    }

    if (minVersion === undefined) {
      const single = features.length === 1 ? features[0] : undefined
      if (single !== undefined) {
        return (session: Session): string | null =>
          session.has(single) ? null : featureReason
      }

      return (session: Session): string | null => {
        for (const feature of features) {
          if (!session.has(feature)) return featureReason
        }

        return null
      }
    }

    return (session: Session): string | null => {
      if (session.version === null || session.version < minVersion) {
        return versionReason
      }

      for (const feature of features) {
        if (!session.has(feature)) return featureReason
      }

      return null
    }
  }

  /**
   * Collects unique feature names from feature and features options
   * @param options version and feature requirements
   */
  private static collectFeatures(options: RequiresOptions): string[] {
    const list: string[] = []
    if (options.feature !== undefined) list.push(options.feature)

    if (options.features !== undefined) {
      for (const item of options.features) {
        if (!list.includes(item)) list.push(item)
      }
    }

    return list
  }

  /**
   * Why a requirement cannot be used, or null
   * @param options version and feature requirements
   * @param features deduplicated required feature names
   */
  private static refusal(
    options: RequiresOptions,
    features: readonly string[],
  ): string | null {
    if (
      options.version !== undefined &&
      (!Number.isInteger(options.version) || options.version < 1)
    ) {
      return 'Version is invalid'
    }

    if (
      options.feature !== undefined &&
      (typeof options.feature !== 'string' || options.feature.length === 0)
    ) {
      return 'Feature is invalid'
    }

    if (options.features !== undefined) {
      for (const item of options.features) {
        if (typeof item !== 'string' || item.length === 0) {
          return 'Feature is invalid'
        }
      }
    }

    if (options.reason === '') {
      return 'Reason is invalid'
    }

    if (options.version === undefined && features.length === 0) {
      return 'Requirement is missing'
    }

    return null
  }
}

/**
 * Turns packets away from a route or class unless the handshake agreed on the required version and features
 * @param options minimum version and required features
 */
export const requires = (options: RequiresOptions): GuardDecorator =>
  Guards.shared.decorator<unknown>(Guards.fixed(Requirement.check(options)))
