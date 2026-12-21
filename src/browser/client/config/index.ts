import type { BrowserSocketConstructor } from '../constructor/index.ts'
import { HandshakeTerms } from '../handshake/index.ts'
import type { ProtocolClientOptions } from '../connection/index.ts'
import { ReconnectBackoff } from '../retry/index.ts'
import { ClientRpc } from '../rpc/index.ts'

/**
 * Validated configuration resolved for ProtocolClient.connect
 * @class
 */
export class ClientConfig {
  /**
   * Default RPC timeout in ms
   */
  private static readonly defaultRpcTimeout: number = 5000

  /**
   * Default cap on concurrent pending RPC requests
   */
  private static readonly defaultMaxPendingRpc: number = 1024

  /**
   * Resolved reconnect backoff manager
   */
  public readonly reconnect: ReconnectBackoff

  /**
   * Resolved handshake terms, or null
   */
  public readonly handshake: HandshakeTerms | null

  /**
   * Clamped default RPC timeout in ms
   */
  public readonly rpcTimeout: number

  /**
   * Maximum concurrent pending RPC requests
   */
  public readonly maxPendingRpc: number

  /**
   * WebSocket constructor
   */
  public readonly socketFactory: BrowserSocketConstructor

  /**
   * @param reconnect resolved reconnect manager
   * @param handshake resolved handshake terms, or null
   * @param rpcTimeout clamped default RPC timeout in ms
   * @param maxPendingRpc maximum pending RPC requests
   * @param socketFactory WebSocket constructor
   */
  private constructor(
    reconnect: ReconnectBackoff,
    handshake: HandshakeTerms | null,
    rpcTimeout: number,
    maxPendingRpc: number,
    socketFactory: BrowserSocketConstructor,
  ) {
    this.reconnect = reconnect
    this.handshake = handshake
    this.rpcTimeout = rpcTimeout
    this.maxPendingRpc = maxPendingRpc
    this.socketFactory = socketFactory
  }

  /**
   * Validates and resolves client options
   * @param url target WebSocket URL
   * @param options protocol and client settings
   */
  public static resolve(
    url: string,
    options: ProtocolClientOptions,
  ): ClientConfig {
    const reconnect = ReconnectBackoff.resolve(options.reconnect)
    const handshakeInput =
      options.handshake ?? options.protocol.handshakeOptions ?? null
    const handshake =
      handshakeInput === null ? null : HandshakeTerms.resolve(handshakeInput)
    const rpcTimeout =
      options.rpcTimeout ??
      options.protocol.rpcOptions?.timeout ??
      ClientConfig.defaultRpcTimeout
    const maxPendingRpc =
      options.maxPendingRpc ??
      options.protocol.rpcOptions?.maxPending ??
      ClientConfig.defaultMaxPendingRpc
    const maxRpcBody = options.protocol.rpcOptions?.maxBody ?? null
    const globalSocket = (
      globalThis as { readonly WebSocket?: BrowserSocketConstructor }
    ).WebSocket
    const socketFactory = options.webSocket ?? globalSocket

    const reason = ClientConfig.refusal(
      url,
      reconnect,
      rpcTimeout,
      maxPendingRpc,
      maxRpcBody,
      socketFactory,
    )
    if (reason !== null || socketFactory === undefined) {
      throw new Error(reason ?? 'WebSocket is unavailable')
    }

    return new ClientConfig(
      reconnect,
      handshake,
      Math.min(rpcTimeout, ClientRpc.maxTimeout),
      maxPendingRpc,
      socketFactory,
    )
  }

  /**
   * Why client options cannot be used, or null
   * @param url target WebSocket URL
   * @param reconnect resolved reconnect manager
   * @param rpcTimeout default RPC timeout in ms
   * @param maxPendingRpc maximum concurrent RPC requests
   * @param maxRpcBody maximum RPC body size in bytes, or null
   * @param socketFactory WebSocket constructor
   */
  private static refusal(
    url: string,
    reconnect: ReconnectBackoff,
    rpcTimeout: number,
    maxPendingRpc: number,
    maxRpcBody: number | null,
    socketFactory: BrowserSocketConstructor | undefined,
  ): string | null {
    if (url.length === 0) return 'URL is invalid'

    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return 'URL is invalid'
    }

    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return 'URL is invalid'
    }

    if (socketFactory === undefined) return 'WebSocket is unavailable'

    const retryRefusal = reconnect.refusal()
    if (retryRefusal !== null) return retryRefusal

    if (!Number.isFinite(rpcTimeout) || rpcTimeout <= 0) {
      return 'RPC timeout is invalid'
    }

    if (!Number.isInteger(maxPendingRpc) || maxPendingRpc < 1) {
      return 'RPC max pending is invalid'
    }

    if (
      maxRpcBody !== null &&
      (!Number.isSafeInteger(maxRpcBody) || maxRpcBody < 1)
    ) {
      return 'RPC body limit is invalid'
    }

    return null
  }
}
