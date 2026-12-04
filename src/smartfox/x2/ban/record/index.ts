import type { BanMode } from '../../packet/moderation/ban/request/index.ts'

/**
 * One of the ban modes
 */
export type BanModeId = (typeof BanMode)[keyof typeof BanMode]

/**
 * One ban as it's saved
 */
export type BanRecord = {
  /**
   * Zone it applies to
   */
  readonly zone: string

  /**
   * What it's tied to
   */
  readonly mode: BanModeId

  /**
   * The banned name or address
   */
  readonly value: string

  /**
   * Clock time it ends in ms
   */
  readonly until: number

  /**
   * Why it was handed out
   */
  readonly reason: string
}
