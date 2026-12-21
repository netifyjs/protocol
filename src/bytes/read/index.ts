import type { ByteReader } from '../reader/index.ts'

/**
 * Reads one field's value
 */
export type Read = (reader: ByteReader) => unknown
