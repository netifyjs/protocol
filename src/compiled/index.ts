/**
 * Builds functions from schema-made source, so each packet class gets code of its own
 * @class
 */
export class Compiled {
  /**
   * Only static helpers
   */
  private constructor() {
    return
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
}
