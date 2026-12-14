import type { StandardSchema } from '../schema/index.ts'
import type { RuleTest } from '../test/index.ts'

/**
 * An extra rule a value has to keep
 */
export type Rule<T> = RuleTest<T> | StandardSchema
