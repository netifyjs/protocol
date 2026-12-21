import type { ByteWriter } from '../writer/index.ts'

/**
 * Writes one field's value
 */
export type Write = (value: unknown, writer: ByteWriter) => void
