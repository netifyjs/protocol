import { Nesting } from '../../../nesting/index.ts'
import type { TreeFields } from '../../../tree/index.ts'

/**
 * Mutable compilation state shared across generated MessagePack helpers
 * @class
 */
export class ShapePlan {
  /**
   * Generated function parameter names
   */
  public readonly parameters: string[]

  /**
   * Generated function parameter values
   */
  public readonly values: unknown[]

  /**
   * Inner helper declarations for nested schemas
   */
  public readonly helpers: string[]

  /**
   * Packets nested inside
   */
  public readonly nesting: Nesting

  /**
   * Helper function name by nested schema class
   */
  private readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  private nextHelper: number

  /**
   * Counter for unique pre-encoded constant names
   */
  private nextConst: number

  /**
   * Plain readers and writers for values with no compiled code
   */
  public readonly fields: TreeFields

  /**
   * Whether any field uses the stash
   */
  public stashes: boolean

  /**
   * @param fields plain readers and writers for values with no compiled code
   * @param parameters initial closure parameter names
   * @param values initial closure parameter values
   */
  public constructor(
    fields: TreeFields,
    parameters: string[] = [],
    values: unknown[] = [],
  ) {
    this.fields = fields
    this.stashes = false
    this.parameters = parameters
    this.values = values
    this.helpers = []
    this.nesting = new Nesting()
    this.helperNames = new Map<unknown, string>()
    this.nextHelper = 0
    this.nextConst = 0
  }

  /**
   * Binds a named closure parameter to its runtime value
   * @param name parameter identifier
   * @param value runtime value bound to it
   */
  public bind(name: string, value: unknown): void {
    this.parameters.push(name)
    this.values.push(value)
  }

  /**
   * Allocates a unique constant parameter name and binds its value
   * @param prefix identifier prefix
   * @param value runtime value bound to it
   */
  public bindConst(prefix: string, value: unknown): string {
    const name = `${prefix}${String(this.nextConst++)}`
    this.parameters.push(name)
    this.values.push(value)
    return name
  }

  /**
   * Helper name previously registered for a nested schema, or undefined
   * @param type nested schema class
   */
  public helperOf(type: unknown): string | undefined {
    return this.helperNames.get(type)
  }

  /**
   * Next unique numeric suffix for a nested helper
   */
  public allocateHelperId(): number {
    return this.nextHelper++
  }

  /**
   * Records the helper function name for a nested schema
   * @param type nested schema class
   * @param name generated helper identifier
   */
  public registerHelper(type: unknown, name: string): void {
    this.helperNames.set(type, name)
  }

  /**
   * Appends a nested helper function source declaration
   * @param source function declaration source
   */
  public pushHelper(source: string): void {
    this.helpers.push(source)
  }
}
