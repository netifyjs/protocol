/**
 * Builds functions from schema-made source, so each packet class gets code of its own
 * @class
 */
export class Compiled {
  /**
   * Whether dynamic function compilation is permitted in this runtime, or null
   */
  private static allowed: boolean | null = null

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Whether dynamic function compilation is permitted in this runtime
   */
  public static supported(): boolean {
    if (Compiled.allowed !== null) return Compiled.allowed

    try {
      new Function('return true')
      Compiled.allowed = true
    } catch {
      Compiled.allowed = false
    }

    return Compiled.allowed
  }

  /**
   * A property name as a quoted literal for generated source
   * @param name any property name
   */
  public static key(name: string): string {
    return JSON.stringify(name)
  }

  /**
   * Runs a factory body with values bound to its parameters and hands back what it returns
   * @param parameters names the body sees
   * @param values what each name is bound to
   * @param body source that returns the built function
   */
  public static build<F>(
    parameters: readonly string[],
    values: readonly unknown[],
    body: string,
  ): F {
    const factory = new Function(...parameters, body) as (
      ...bound: readonly unknown[]
    ) => F

    return factory(...values)
  }

  /**
   * Runs a factory body if dynamic compilation is allowed, or returns null
   * @param parameters names the body sees
   * @param values what each name is bound to
   * @param body source that returns the built function
   */
  public static tryBuild<F>(
    parameters: readonly string[],
    values: readonly unknown[],
    body: string,
  ): F | null {
    if (Compiled.allowed === false) return null

    try {
      const built = Compiled.build<F>(parameters, values, body)
      Compiled.allowed = true
      return built
    } catch (error) {
      if (
        error instanceof EvalError ||
        error instanceof TypeError ||
        typeof (globalThis as { readonly trustedTypes?: unknown })
          .trustedTypes !== 'undefined'
      ) {
        Compiled.allowed = false
        return null
      }

      throw error
    }
  }
}
