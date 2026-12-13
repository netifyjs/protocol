/**
 * Default settings for request and reply RPC on a protocol
 */
export type RpcOptions = {
  /**
   * Default time in ms before an unanswered request rejects, 5000 by default
   */
  readonly timeout?: number

  /**
   * Most concurrent in-flight requests per session, 1024 by default
   */
  readonly maxPending?: number

  /**
   * Largest encoded request body allowed in bytes
   */
  readonly maxBody?: number

  /**
   * Whether uncaught handler error messages are sent to the peer, true by default
   */
  readonly exposeErrors?: boolean
}

/**
 * Per-call overrides for a single RPC request
 */
export type AskOptions = {
  /**
   * Time in ms before this request rejects
   */
  readonly timeout?: number

  /**
   * Signal cancelling this request early
   */
  readonly signal?: AbortSignal
}

/**
 * Validated request and reply RPC limits shared by every connection
 * @class
 */
export class Rpc {
  /**
   * Default request timeout in ms
   */
  public static readonly defaultTimeout: number = 5000

  /**
   * Longest timeout supported by signed 32-bit timers, in ms
   */
  public static readonly maxTimeout: number = 2_147_483_647

  /**
   * Default concurrent pending request cap per session
   */
  public static readonly defaultMaxPending: number = 1024

  /**
   * Default request timeout in ms
   */
  public readonly timeout: number

  /**
   * Most concurrent pending requests per session
   */
  public readonly maxPending: number

  /**
   * Largest encoded request body allowed in bytes, or null
   */
  public readonly maxBody: number | null

  /**
   * Whether uncaught handler error messages are sent to the peer
   */
  public readonly exposeErrors: boolean

  /**
   * @param timeout default request timeout in ms
   * @param maxPending most concurrent pending requests per session
   * @param maxBody largest encoded request body allowed in bytes, or null
   * @param exposeErrors whether uncaught handler error messages are sent to the peer
   */
  private constructor(
    timeout: number,
    maxPending: number,
    maxBody: number | null,
    exposeErrors: boolean,
  ) {
    this.timeout = timeout
    this.maxPending = maxPending
    this.maxBody = maxBody
    this.exposeErrors = exposeErrors
  }

  /**
   * Terms for RPC on a protocol, checked up front
   * @param options timeout and concurrency limits
   */
  public static of(options: RpcOptions = {}): Rpc {
    const timeout = options.timeout ?? Rpc.defaultTimeout
    const maxPending = options.maxPending ?? Rpc.defaultMaxPending
    const maxBody = options.maxBody ?? null
    const exposeErrors = options.exposeErrors ?? true

    const reason = Rpc.refusal(timeout, maxPending, maxBody, exposeErrors)
    if (reason !== null) throw new Error(reason)

    return new Rpc(timeout, maxPending, maxBody, exposeErrors)
  }

  /**
   * Why some RPC settings cannot be used, or null
   * @param timeout default request timeout in ms
   * @param maxPending most concurrent pending requests per session
   * @param maxBody largest encoded request body allowed in bytes, or null
   * @param exposeErrors whether uncaught handler error messages are sent to the peer
   */
  private static refusal(
    timeout: number,
    maxPending: number,
    maxBody: number | null,
    exposeErrors: boolean,
  ): string | null {
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > Rpc.maxTimeout) {
      return 'RPC timeout is invalid'
    }

    if (!Number.isInteger(maxPending) || maxPending < 1) {
      return 'RPC max pending is invalid'
    }

    if (maxBody !== null && (!Number.isInteger(maxBody) || maxBody < 1)) {
      return 'RPC body limit is invalid'
    }

    if (typeof exposeErrors !== 'boolean') {
      return 'RPC error policy is invalid'
    }

    return null
  }
}
