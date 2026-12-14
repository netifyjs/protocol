/**
 * Positional constructor for a plain packet subclass
 */
export type PacketMaker<P> = new (...values: unknown[]) => P
