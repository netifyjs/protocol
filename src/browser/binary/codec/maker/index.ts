/**
 * Positional constructor for a plain Packet.of subclass
 */
export type PacketMaker<P> = new (...values: unknown[]) => P
