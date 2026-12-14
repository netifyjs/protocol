import type { GuardPlan } from '../../../guard/table/index.ts'

/**
 * One class-level guard plan paired with its owner label
 */
export type ClassGuardPlan = {
  /**
   * Class name used as the base rate limit label
   */
  readonly label: string

  /**
   * Factory building the guard instance
   */
  readonly plan: GuardPlan
}
