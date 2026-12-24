import { syncFeature } from '../../../sync/feature/index.ts'
import { resumeFeature } from '../../resume/feature/index.ts'
import { returnFeature } from '../../resume/return/index.ts'

/**
 * Features the protocol adds for itself
 * @class
 */
export class OwnFeatures {
  /**
   * Their names
   */
  private static readonly names: ReadonlySet<string> =
    /* @__PURE__ */ new Set<string>([resumeFeature, returnFeature, syncFeature])

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * The ones the app asked for
   * @param features everything both ends agreed on
   */
  public static without(features: readonly string[]): string[] {
    return features.filter(
      (feature: string): boolean => !OwnFeatures.names.has(feature),
    )
  }
}
