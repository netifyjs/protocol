/**
 * Compiled partial field overlay constructing a packet directly
 */
export type DeltaMerger<P> = (base: P, changes: Partial<P>) => P
