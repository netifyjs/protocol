import type { FieldType } from '../../../../../field/base/index.ts'
import type { TransformField } from '../../../../../field/transform/index.ts'
import type { TreeFields } from '../../../../../tree/index.ts'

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
   * Plain readers for values with no byte reader
   */
  private readonly fields: TreeFields

  /**
   * @param parameters initial bound parameter names
   * @param values initial bound parameter values
   * @param fields plain readers for values with no byte reader
   */
  public constructor(
    parameters: string[],
    values: unknown[],
    fields: TreeFields,
  ) {
    this.parameters = parameters
    this.values = values
    this.helpers = []
    this.helperNames = new Map<unknown, string>()
    this.nextHelper = 0
    this.fields = fields
  }

  /**
   * Adds a field's own rules to the end of its read
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param code statements reading it
   */
  public ruled(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    code: string,
  ): string {
    if (field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    this.bind(ruleParam, field)
    return `${code}\nif (${ruleParam}.breach(${value}) !== null) return null`
  }

  /**
   * Statements decoding a wire value once it's read
   * @param field the transform field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param emit reads the wire value
   */
  public decoded(
    field: TransformField<unknown, unknown>,
    value: string,
    tag: string,
    emit: (wire: string) => string,
  ): string {
    const wire = `tw_${tag}`
    const owner = `tr_${tag}`
    this.bind(owner, field)

    return [
      `let ${wire}`,
      emit(wire),
      `try { ${value} = ${owner}.decode(${wire}) } catch { return null }`,
      `if (${owner}.wireFault(${value}) !== null) return null`,
    ].join('\n')
  }

  /**
   * Statement reading a value through its plain reader
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param raw expression for the plain value
   */
  public plain(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    raw: string,
  ): string {
    const readParam = `il_${tag}`
    this.bind(readParam, this.fields.reader(field))

    return `try { ${value} = ${readParam}(${raw}) } catch { return null }`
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
