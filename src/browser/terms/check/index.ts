import type { BrowserRpcOptions } from '../rpc/index.ts'

/**
 * Checks optional browser RPC settings
 * @class
 */
export class BrowserRpcTerms {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Throws on out-of-range RPC options
   * @param options caller RPC settings
   */
  public static check(options: BrowserRpcOptions): void {
    const reason = BrowserRpcTerms.refusal(options)
    if (reason !== null) throw new Error(reason)
  }

  /**
   * Why RPC options cannot be used, or null
   * @param options caller RPC settings
   */
  private static refusal(options: BrowserRpcOptions): string | null {
    if (
      options.timeout !== undefined &&
      (!Number.isFinite(options.timeout) || options.timeout <= 0)
    ) {
      return 'RPC timeout is invalid'
    }

    if (
      options.maxPending !== undefined &&
      (!Number.isSafeInteger(options.maxPending) || options.maxPending < 1)
    ) {
      return 'RPC max pending is invalid'
    }

    if (
      options.maxBody !== undefined &&
      (!Number.isSafeInteger(options.maxBody) || options.maxBody < 1)
    ) {
      return 'RPC body limit is invalid'
    }

    return null
  }
}
