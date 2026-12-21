import type { PacketReader } from '../../format/binary/reader/index.ts'

/**
 * Compiled sparse patch decoder constructing a packet directly
 */
export type DeltaApplier<P> = (base: P, mask: number, reader: PacketReader) => P
