import { Field } from '../../../../field/builder/index.ts'

/**
 * A handoff token from ShardLink
 */
export const token = Field.string({ min: 1, max: 64, prefix: 1 })
