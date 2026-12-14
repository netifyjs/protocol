import type { RuleTest } from '../test/index.ts'
import type { Rule } from '../type/index.ts'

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
