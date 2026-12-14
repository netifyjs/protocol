/**
 * Says why a value breaks a rule, or null
 */
export type RuleTest<T> = (value: T) => string | null
