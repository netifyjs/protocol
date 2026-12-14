import type { Rule } from '../../field/rule/index.ts'
import type { InvalidOptions } from '../../invalid/index.ts'
import type { Fields } from '../../schema/fields/index.ts'
import type { Values } from '../../schema/values/index.ts'

/**
 * Settings for a whole packet
 */
export type PacketOptions<F extends Fields> = {
  /**
   * Rules across its fields, a test giving the reason or a Standard Schema
   */
  readonly check?: Rule<Values<F>> | readonly Rule<Values<F>>[]

  /**
   * Per-packet override for inbound invalid packet handling
   */
  readonly invalid?: InvalidOptions
}
