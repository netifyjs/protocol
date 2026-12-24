import type { ClientOptions } from '../options/index.ts'
import { ReconnectBackoff } from '../retry/index.ts'
import { ClientRpc } from '../rpc/index.ts'
import type { ClientTransport } from '../transport/index.ts'

/**
 * Checked settings a client runs on
 * @class
 */
export class ClientConfig {
  /**
   * Default RPC timeout in ms
   */
  private static readonly defaultRpcTimeout: number = 5000

  /**
   * Default cap on requests in flight
   */
  private static readonly defaultMaxPendingRpc: number = 1024

  /**
   * Paces reconnect attempts
   */
  public readonly reconnect: ReconnectBackoff

  /**
   * Default RPC timeout in ms
   */
  public readonly rpcTimeout: number

  /**
   * Most requests in flight at once
   */
  public readonly maxPendingRpc: number

  /**
   * Largest request body in bytes, or null
   */
  public readonly maxRpcBody: number | null

  /**
   * @param reconnect paces reconnect attempts
   * @param rpcTimeout default RPC timeout in ms
   * @param maxPendingRpc most requests in flight at once
   * @param maxRpcBody largest request body in bytes, or null
   */
  private constructor(
    reconnect: ReconnectBackoff,
    rpcTimeout: number,
    maxPendingRpc: number,
    maxRpcBody: number | null,
  ) {
    this.reconnect = reconnect
    this.rpcTimeout = rpcTimeout
    this.maxPendingRpc = maxPendingRpc
    this.maxRpcBody = maxRpcBody
  }

  /**
   * Checks the options and fills in defaults
   * @param url server address
   * @param options settings from the caller
   * @param transport opens the connections
   */
  public static resolve(
    url: string,
    options: ClientOptions,
    transport: ClientTransport,
  ): ClientConfig {
    const terms = transport.rpc
    const config = new ClientConfig(
      ReconnectBackoff.resolve(options.reconnect),
      Math.min(
        options.rpcTimeout ?? terms?.timeout ?? ClientConfig.defaultRpcTimeout,
        ClientRpc.maxTimeout,
      ),
      options.maxPendingRpc ??
        terms?.maxPending ??
        ClientConfig.defaultMaxPendingRpc,
      terms?.maxBody ?? null,
    )

    const reason = config.refusal(url, transport)
    if (reason !== null) throw new Error(reason)

    return config
  }

  /**
   * Why a client can't run on this, or null
   * @param url server address
   * @param transport opens the connections
   */
  private refusal(url: string, transport: ClientTransport): string | null {
    if (!URL.canParse(url)) return 'URL is invalid'

    const parsed = new URL(url)
    if (!transport.schemes.includes(parsed.protocol)) return 'URL is invalid'
    if (parsed.hostname.length === 0) return 'URL is invalid'

    const retryRefusal = this.reconnect.refusal()
    if (retryRefusal !== null) return retryRefusal

    if (!Number.isFinite(this.rpcTimeout) || this.rpcTimeout <= 0) {
      return 'RPC timeout is invalid'
    }

    if (!Number.isInteger(this.maxPendingRpc) || this.maxPendingRpc < 1) {
      return 'RPC max pending is invalid'
    }

    if (
      this.maxRpcBody !== null &&
      (!Number.isSafeInteger(this.maxRpcBody) || this.maxRpcBody < 1)
    ) {
      return 'RPC body limit is invalid'
    }

    return null
  }
}
