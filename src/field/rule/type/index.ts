import type { RuleTest } from '../test/index.ts'

/**
 * One problem a Standard Schema validator found
 */
export type StandardIssue = {
  /**
   * What's wrong
   */
  readonly message: string
}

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

/**
 * Any validator that follows Standard Schema, like zod, valibot or arktype
 */
export type StandardSchema = {
  /**
   * The spec's entry point
   */
  readonly '~standard': {
    /**
     * Spec version
     */
    readonly version: 1

    /**
     * Library that made it
     */
    readonly vendor: string

    /**
     * Checks a value
     * @param value anything
     */
    readonly validate: (
      value: unknown,
    ) => StandardResult | Promise<StandardResult>
  }
}

/**
 * An extra rule a value has to keep
 */
export type Rule<T> = RuleTest<T> | StandardSchema
