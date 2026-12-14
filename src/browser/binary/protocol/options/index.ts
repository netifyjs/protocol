import type { BrowserEndian } from '../../../terms/endian/index.ts'

/**
 * Options for a browser binary protocol
 */
export type BrowserBinaryOptions = {
  /**
   * Bytes in the frame length prefix
   */
  readonly length: 1 | 2 | 4

  /**
   * Bytes in the opcode after the length prefix
   */
  readonly opcode: 1 | 2

  /**
   * Byte order of every multi-byte number, big by default
   */
  readonly endian?: BrowserEndian

  /**
   * Most bytes a frame body may take after its length prefix
   */
  readonly maxFrameLength?: number
}
