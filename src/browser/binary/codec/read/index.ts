import type { BrowserBinaryReader } from '../reader/index.ts'

/**
 * Reads one field value from a browser binary reader
 */
export type Read = (reader: BrowserBinaryReader) => unknown
