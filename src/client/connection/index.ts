import {
  type BrowserClientOptions,
  SocketTransport,
} from '../../browser/client/transport/index.ts'
import { Protocol } from '../../protocol/base/index.ts'
import { ProtocolClientBase } from '../base/index.ts'
import type { NativeClientOptions } from '../native/options/index.ts'
import { NativeTransport } from '../native/transport/index.ts'
import type { ClientTransport } from '../transport/index.ts'

/**
 * Settings for ProtocolClient.connect
 */
export type ProtocolClientOptions = NativeClientOptions | BrowserClientOptions

/**
 * Protocol client for Bun and Node
 * @class
 */
export class ProtocolClient extends ProtocolClientBase {
  /**
   * @param url server address
   * @param options protocol and client settings
   */
  private constructor(url: string, options: ProtocolClientOptions) {
    super(url, options, ProtocolClient.transport(options))
  }

  /**
   * Connects to a server over TCP, TLS, WebSocket or reliable UDP
   * @param url server address
   * @param options protocol and client settings
   */
  public static connect(
    url: string,
    options: ProtocolClientOptions,
  ): ProtocolClient {
    return new ProtocolClient(url, options)
  }

  /**
   * Picks the transport a protocol can use
   * @param options protocol and client settings
   */
  private static transport(options: ProtocolClientOptions): ClientTransport {
    return ProtocolClient.isNative(options)
      ? new NativeTransport(options)
      : new SocketTransport(options)
  }

  /**
   * Whether the protocol runs on Netify itself
   * @param options protocol and client settings
   */
  private static isNative(
    options: ProtocolClientOptions,
  ): options is NativeClientOptions {
    return options.protocol instanceof Protocol
  }
}
