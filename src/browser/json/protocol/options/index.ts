import type { UnknownFields } from '../../../../tree/index.ts'
import type { BrowserDelimiter } from '../../../terms/delimiter/index.ts'

/**
 * Options for a browser JSON protocol
 */
export type BrowserJsonOptions = {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields

  /**
   * Most bytes a frame may take, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Stream delimiter expected inside RPC envelopes, line by default
   */
  readonly delimiter?: BrowserDelimiter
}
