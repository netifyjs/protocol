import type { InvalidOptions } from '../../invalid/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import type { TreeShape } from '../../tree/index.ts'
import type { Formatter } from '../format/formatter/index.ts'
import type { ByteReader } from '../read/reader/index.ts'
import type { FastBytes } from '../write/pair/index.ts'

/**
 * One packet registered on a JSON protocol
 */
export type JsonEntry = {
  /**
   * Its name on the wire
   */
  readonly name: string

  /**
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Pre-encoded opening tag bytes up to the closing quote of the packet name
   */
  readonly tagBytes: Uint8Array

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Direct byte reader for canonical JSON, or null
   */
  readonly fastRead: ByteReader | null

  /**
   * Direct byte bound and writer for plain JSON, or null
   */
  readonly fastBytes: FastBytes | null

  /**
   * Direct JSON formatter, or null
   */
  readonly write: Formatter | null
}
