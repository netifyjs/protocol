import type { Guard } from '../guard/index.ts'

/**
 * Builds a guard for one handler
 */
export type GuardPlan = (label: string, slot?: number, owner?: object) => Guard
