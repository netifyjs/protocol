import {
  BrowserBinaryProtocol,
  type BrowserBinaryOptions,
} from '../binary/protocol/index.ts'
import {
  BrowserJsonProtocol,
  type BrowserJsonOptions,
} from '../json/protocol/index.ts'
import {
  BrowserMessagePackProtocol,
  type BrowserMessagePackOptions,
} from '../msgpack/protocol/index.ts'

export { BrowserBinaryProtocol } from '../binary/protocol/index.ts'
export type { BrowserBinaryOptions } from '../binary/protocol/index.ts'
export { BrowserJsonProtocol } from '../json/protocol/index.ts'
export type { BrowserJsonOptions } from '../json/protocol/index.ts'
export { BrowserMessagePackProtocol } from '../msgpack/protocol/index.ts'
export type { BrowserMessagePackOptions } from '../msgpack/protocol/index.ts'
export type {
  BrowserDelimiter,
  BrowserFormat,
  BrowserHandshakeOptions,
  BrowserRole,
  BrowserRpcOptions,
  BrowserWire,
} from '../terms/index.ts'

/**
 * Static builders for browser wire protocols
 * @class
 */
export class BrowserProtocol {
  /**
   * Creates a browser JSON protocol
   * @param options framing and tag settings
   */
  public static json(options?: BrowserJsonOptions): BrowserJsonProtocol {
    return BrowserJsonProtocol.of(options)
  }

  /**
   * Creates a browser binary protocol
   * @param options frame layout settings
   */
  public static binary(options: BrowserBinaryOptions): BrowserBinaryProtocol {
    return BrowserBinaryProtocol.of(options)
  }

  /**
   * Creates a browser MessagePack protocol
   * @param options framing and tag settings
   */
  public static msgpack(
    options?: BrowserMessagePackOptions,
  ): BrowserMessagePackProtocol {
    return BrowserMessagePackProtocol.of(options)
  }
}
