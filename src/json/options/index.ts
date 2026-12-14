import type { TextFraming } from '../../text/protocol/index.ts'
import type { UnknownFields } from '../../tree/index.ts'

/**
 * How a JSON protocol frames and tags its packets
 */
export type JsonOptions = TextFraming & {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields
}
