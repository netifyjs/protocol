import type { StandardIssue } from '../issue/index.ts'

/**
 * What a Standard Schema validator hands back
 */
export type StandardResult =
  | {
      /**
       * The value it accepted
       */
      readonly value: unknown

      /**
       * Left out on success
       */
      readonly issues?: undefined
    }
  | {
      /**
       * Every problem found
       */
      readonly issues: readonly StandardIssue[]
    }
