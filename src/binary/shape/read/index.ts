import type { PacketReader } from '../../reader/index.ts'

/**
 * Reads one field's value
 */
export type Read = (reader: PacketReader) => unknown
