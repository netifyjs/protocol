/**
 * Why a packet is turned away, or null to let it through
 */
export type Verdict = string | null | Promise<string | null>
