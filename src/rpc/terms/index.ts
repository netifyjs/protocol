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
   * @param timeout default request timeout in ms
   * @param maxPending most concurrent pending requests per session
   */
  private constructor(timeout: number, maxPending: number) {
    this.timeout = timeout
    this.maxPending = maxPending
  }

  /**
   * Terms for RPC on a protocol, checked up front
   * @param options timeout and concurrency limits
   */
  public static of(options: RpcOptions = {}): Rpc {
    const timeout = options.timeout ?? Rpc.defaultTimeout
    const maxPending = options.maxPending ?? Rpc.defaultMaxPending

    const reason = Rpc.refusal(timeout, maxPending)
    if (reason !== null) throw new Error(reason)

    return new Rpc(timeout, maxPending)
  }

  /**
   * Why some RPC settings cannot be used, or null
   * @param timeout default request timeout in ms
   * @param maxPending most concurrent pending requests per session
   */
  private static refusal(timeout: number, maxPending: number): string | null {
    if (!Number.isFinite(timeout) || timeout <= 0) {
      return 'RPC timeout is invalid'
    }

    if (!Number.isInteger(maxPending) || maxPending < 1) {
      return 'RPC max pending is invalid'
    }

    return null
  }
}
