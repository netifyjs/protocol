import type { PacketWriter } from '../../writer/index.ts'

/**
 * Writes a whole packet
 */
export type Encode = (packet: object, writer: PacketWriter) => void
