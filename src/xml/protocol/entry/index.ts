import type { InvalidOptions } from '../../../invalid/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { TreeShape } from '../../../tree/index.ts'
import type { XmlShape } from '../../shape/index.ts'
import type { XmlByteReader } from '../bytes/reader/decoder/index.ts'
import type { XmlFastBytes } from '../bytes/writer/fast/index.ts'
import type { XmlFormatter } from '../element/formatter/index.ts'
import type { XmlParser } from '../element/parser/index.ts'

/**
 * One packet the XML protocol knows
 */
export type XmlEntry = {
  /**
   * Its element name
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
   * Opening root tag bytes
   */
  readonly openBytes: Uint8Array

  /**
   * Its elements as plain values
   */
  readonly xml: XmlShape

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Direct byte reader for canonical XML, or null
   */
  readonly fastRead: XmlByteReader | null

  /**
   * Direct byte bound and writer for plain XML, or null
   */
  readonly fastBytes: XmlFastBytes | null

  /**
   * Direct XML parser, or null
   */
  readonly read: XmlParser | null

  /**
   * Direct XML formatter, or null
   */
  readonly write: XmlFormatter | null
}
