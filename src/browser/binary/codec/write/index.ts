import type { BrowserBinaryWriter } from '../writer/index.ts'

/**
 * Writes one field value into a browser binary writer
 */
export type Write = (value: unknown, writer: BrowserBinaryWriter) => void
