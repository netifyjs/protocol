/**
 * Shared compilation state for a canonical XML byte reader
 * @class
 */
export class XmlReadState {
  /**
   * Compiled function parameter names
   */
  public readonly parameters: string[]

  /**
   * Compiled function parameter values
   */
  public readonly values: unknown[]

  /**
   * Inner helper declarations for nested schemas
   */
  public readonly helpers: string[]

  /**
   * Helper function name by nested schema class
   */
  private readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  private nextHelper: number

  /**
   * @param parameters initial bound parameter names
   * @param values initial bound parameter values
   */
  public constructor(parameters: string[], values: unknown[]) {
    this.parameters = parameters
    this.values = values
    this.helpers = []
    this.helperNames = new Map<unknown, string>()
    this.nextHelper = 0
  }

  /**
   * Binds a named runtime value into the compiled reader closure
   * @param name parameter identifier
   * @param value bound value
   */
  public bind(name: string, value: unknown): void {
    this.parameters.push(name)
    this.values.push(value)
  }

  /**
   * Compiled helper name already registered for a nested schema, or undefined
   * @param type nested schema class
   */
  public helperFor(type: unknown): string | undefined {
    return this.helperNames.get(type)
  }

  /**
   * Allocates a helper identifier for a nested schema class
   * @param type nested schema class
   */
  public allocateHelper(type: unknown): number {
    const id = this.nextHelper++
    this.helperNames.set(type, `rn_${String(id)}`)
    return id
  }

  /**
   * Appends a nested schema helper declaration
   * @param source function declaration source
   */
  public addHelper(source: string): void {
    this.helpers.push(source)
  }
}
