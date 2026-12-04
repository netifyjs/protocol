import type { PacketType } from '../../../../dispatch/route/index.ts'
import type { PacketFormat } from '../../../../format/index.ts'

import type { XmlReader, XmlWriter } from '../../xml/index.ts'

/**
 * How one system message reads from and writes to its body element
 */
export type SystemFormat<P = object> = PacketFormat<P, XmlReader, XmlWriter> & {
  /**
   * The action name in the body element
   */
  readonly action: string

  /**
   * Packet class this format is for
   */
  readonly type: PacketType<P>
}
