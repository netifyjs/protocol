import type { InvalidOptions } from '../../../invalid/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { DirectRead } from '../../shape/direct/read/index.ts'
import type { DirectWrite } from '../../shape/direct/write/index.ts'
import type { BinaryShape } from '../../shape/layout/index.ts'

/**
 * One packet registered on a binary protocol
 */
export type BinaryEntry = {
  /**
   * Its number on the wire
   */
  readonly opcode: number

  /**
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Its schema as read and write steps
   */
  readonly shape: BinaryShape<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Direct byte reader for primitive schemas, or null
   */
  readonly fastRead: DirectRead<object> | null

  /**
   * Direct framed byte writer for primitive schemas, or null
   */
  readonly fastWrite: DirectWrite | null

  /**
   * Precomputed framed byte room for fixed-size packets, or -1
   */
  readonly fixedRoom: number
}
