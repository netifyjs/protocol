import type { PacketReader } from '../../reader/index.ts'

/**
 * Reads a whole packet
 */
export type Decode<P> = (reader: PacketReader) => P
