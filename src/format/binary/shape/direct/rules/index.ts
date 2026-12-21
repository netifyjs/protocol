import type { FieldType } from '../../../../../field/base/index.ts'
import type { DirectContext } from '../context/index.ts'

/**
 * Puts a field's own rules between checking a value and writing it
 * @class
 */
export class DirectRules {
  /**
   * Name of the field in compiled code
   */
  public readonly owner: string

  /**
   * The field
   */
  private readonly field: FieldType<unknown>

  /**
   * Local variable holding the value
   */
  private readonly value: string

  /**
   * Suffix for helper variables
   */
  private readonly tag: string

  /**
   * Compilation state
   */
  private readonly context: DirectContext

  /**
   * Whether the field is handed to compiled code yet
   */
  private bound: boolean

  /**
   * @param field the field
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  public constructor(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
  ) {
    this.owner = `f_${tag}`
    this.field = field
    this.value = value
    this.tag = tag
    this.context = context
    this.bound = false
  }

  /**
   * Hands the field to compiled code
   */
  public bind(): void {
    if (this.bound) return

    this.bound = true
    this.context.parameters.push(this.owner)
    this.context.values.push(this.field)
  }

  /**
   * Statements running the field's own rules
   */
  public lines(): string[] {
    if (this.field.rules.length === 0) return []

    this.bind()
    return [
      `const rr_${this.tag} = ${this.owner}.breach(${this.value})`,
      `if (rr_${this.tag} !== null) throw new Failure(rr_${this.tag})`,
    ]
  }

  /**
   * Checks, then rules, then writes
   * @param check statements checking the value
   * @param write statements writing it
   */
  public fuse(check: string, write: string): string {
    return [check, ...this.lines(), write]
      .filter((line: string): boolean => line.length > 0)
      .join('\n')
  }
}
