import type { BrowserReconnectOptions } from '../reconnect/index.ts'

/**
 * Exponential backoff and timer management for automatic reconnects
 * @class
 */
export class ReconnectBackoff {
  /**
   * Longest timeout supported by signed 32-bit timers, in ms
   */
  private static readonly maxTimeout: number = 2_147_483_647

  /**
   * Whether automatic reconnection is active
   */
  private readonly enabled: boolean

  /**
   * Base delay in ms
   */
  private readonly initialDelay: number

  /**
   * Maximum delay in ms
   */
  private readonly maxDelay: number

  /**
   * Maximum attempts, or 0 for unlimited
   */
  private readonly maxAttempts: number

  /**
   * Consecutive reconnect attempts since the last ready connection
   */
  private attempts: number

  /**
   * Active reconnect backoff timer, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * @param enabled whether automatic reconnection is active
   * @param initialDelay base delay in ms
   * @param maxDelay maximum delay in ms
   * @param maxAttempts maximum attempts, or 0 for unlimited
   */
  private constructor(
    enabled: boolean,
    initialDelay: number,
    maxDelay: number,
    maxAttempts: number,
  ) {
    this.enabled = enabled
    this.initialDelay = initialDelay
    this.maxDelay = maxDelay
    this.maxAttempts = maxAttempts
    this.attempts = 0
    this.timer = null
  }

  /**
   * Normalises boolean or partial reconnect options
   * @param options caller reconnect setting
   */
  public static resolve(
    options: BrowserReconnectOptions | boolean | undefined,
  ): ReconnectBackoff {
    if (options === false) {
      return new ReconnectBackoff(false, 250, 10_000, 0)
    }

    if (options === true || options === undefined) {
      return new ReconnectBackoff(true, 250, 10_000, 0)
    }

    return new ReconnectBackoff(
      options.enabled ?? true,
      options.initialDelay ?? 250,
      options.maxDelay ?? 10_000,
      options.maxAttempts ?? 0,
    )
  }

  /**
   * Why reconnect settings cannot be used, or null
   */
  public refusal(): string | null {
    if (!Number.isFinite(this.initialDelay) || this.initialDelay < 0) {
      return 'Reconnect delay is invalid'
    }

    if (!Number.isFinite(this.maxDelay) || this.maxDelay < this.initialDelay) {
      return 'Reconnect max delay is invalid'
    }

    if (!Number.isInteger(this.maxAttempts) || this.maxAttempts < 0) {
      return 'Reconnect attempts is invalid'
    }

    return null
  }

  /**
   * Schedules the next reconnect attempt with capped exponential backoff
   * @param reconnect callback invoking the next socket open
   */
  public schedule(reconnect: () => void): boolean {
    this.cancel()
    if (
      !this.enabled ||
      (this.maxAttempts !== 0 && this.attempts >= this.maxAttempts)
    ) {
      return false
    }

    const rawDelay =
      this.initialDelay === 0
        ? 0
        : Math.min(this.maxDelay, this.initialDelay * 2 ** this.attempts)
    const delay = Math.min(rawDelay, ReconnectBackoff.maxTimeout)
    this.attempts += 1
    this.timer = setTimeout((): void => {
      this.timer = null
      reconnect()
    }, delay)
    return true
  }

  /**
   * Resets consecutive reconnect attempts after a ready connection
   */
  public reset(): void {
    this.attempts = 0
  }

  /**
   * Cancels the active reconnect timer
   */
  public cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
