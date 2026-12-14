import type { StandardResult } from '../result/index.ts'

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
