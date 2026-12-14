import type { BrowserBinaryOptions } from '../binary/protocol/options/index.ts'
import { BrowserBinaryProtocol } from '../binary/protocol/wire/index.ts'
import type { BrowserJsonOptions } from '../json/protocol/options/index.ts'
import { BrowserJsonProtocol } from '../json/protocol/wire/index.ts'
import type { BrowserMessagePackOptions } from '../msgpack/protocol/options/index.ts'
import { BrowserMessagePackProtocol } from '../msgpack/protocol/wire/index.ts'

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
