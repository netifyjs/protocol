import { ProtocolClientBase } from '../../../client/base/index.ts'
import {
  type BrowserClientOptions,
  SocketTransport,
} from '../transport/index.ts'

/**
 * Protocol client for browsers
 * @class
 */
export class ProtocolClient extends ProtocolClientBase {
  /**
   * @param url server address
   * @param options protocol and client settings
   */
  private constructor(url: string, options: BrowserClientOptions) {
    super(url, options, new SocketTransport(options))
  }

  /**
   * Connects to a WebSocket server
   * @param url server address
   * @param options protocol and client settings
   */
  public static connect(
    url: string,
    options: BrowserClientOptions,
  ): ProtocolClient {
    return new ProtocolClient(url, options)
  }
}
