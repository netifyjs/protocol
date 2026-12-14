import type { PacketWriter } from '../../writer/index.ts'

/**
 * Writes one field's value
 */
export type Write = (value: unknown, writer: PacketWriter) => void
