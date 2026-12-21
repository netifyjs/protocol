import { Field } from '../../../../field/builder/index.ts'

/**
 * Feature names a handshake carries
 */
export const features = Field.list<string>(
  Field.string({ min: 1, max: 32, pattern: /[a-z0-9_.-]+/, prefix: 1 }),
  { max: 32, prefix: 1 },
)
