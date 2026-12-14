import type { UnknownFields } from '../../../../tree/index.ts'
import type { BrowserEndian } from '../../../terms/endian/index.ts'

/**
 * Options for a browser MessagePack protocol
 */
export type BrowserMessagePackOptions = {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields

  /**
   * Most bytes a packet may take, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Bytes in the length prefix inside RPC envelopes, 4 by default
   */
  readonly length?: 1 | 2 | 4

  /**
   * Byte order of the RPC envelope length prefix, big by default
   */
  readonly endian?: BrowserEndian
}
