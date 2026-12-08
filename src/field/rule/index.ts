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
 * Says why a value breaks a rule, or null
 */
export type RuleTest<T> = (value: T) => string | null

/**
 * An extra rule a value has to keep
 */
export type Rule<T> = RuleTest<T> | StandardSchema

/**
 * Runs rules against values
 * @class
 */
export class Rules {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * The first rule a value breaks, or null
   * @param rules every rule in order
   * @param value what's being checked
   */
  public static breach(
    rules: readonly Rule<never>[],
    value: unknown,
  ): string | null {
    for (const rule of rules) {
      const reason = Rules.verdict(rule, value)
      if (reason !== null) return reason
    }

    return null
  }

  /**
   * Marks a promise the caller already refused as handled
   * @param result an async validator's answer
   */
  private static settle(result: Promise<unknown>): void {
    result.then(Rules.ignore, Rules.ignore)
  }

  /**
   * Drops an outcome nobody waits for
   */
  private static readonly ignore = (): undefined => undefined

  /**
   * Why a value breaks one rule, or null
   * @param rule a test or a Standard Schema
   * @param value what's being checked
   */
  private static verdict(rule: Rule<never>, value: unknown): string | null {
    if (typeof rule === 'function') return (rule as RuleTest<unknown>)(value)

    const result = rule['~standard'].validate(value)
    if (result instanceof Promise) {
      Rules.settle(result)
      throw new Error('Check is async')
    }

    if (result.issues === undefined) return null

    return result.issues[0]?.message ?? 'Value is invalid'
  }
}
