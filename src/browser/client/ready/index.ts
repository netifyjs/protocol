/**
 * Lazily created deferred tracking connection readiness
 * @class
 */
export class ReadyGate {
  /**
   * Active pending promise resolvers, or null
   */
  private deferred: PromiseWithResolvers<undefined> | null

  /**
   * Starts with no waiting promise
   */
  public constructor() {
    this.deferred = null
  }

  /**
   * Returns a promise settling on the next ready or terminal state
   */
  public wait(): Promise<void> {
    this.deferred ??= Promise.withResolvers<undefined>()
    return this.deferred.promise
  }

  /**
   * Resolves the waiting readiness promise
   */
  public resolve(): void {
    const deferred = this.deferred
    if (deferred === null) return

    this.deferred = null
    deferred.resolve(undefined)
  }

  /**
   * Rejects the waiting readiness promise
   * @param error failure reason
   */
  public reject(error: Error): void {
    const deferred = this.deferred
    if (deferred === null) return

    this.deferred = null
    deferred.reject(error)
  }
}
