import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * One of a fixed set of names, sent as its index on binary wires
 * @class
 */
export class ChoiceField<T extends string> extends FieldType<T> {
  /**
   * Every name allowed, in wire order
   */
  public readonly names: readonly T[]

  /**
   * Each name's index
   */
  private readonly indexes: ReadonlyMap<string, number>

  /**
   * @param names every name allowed, in wire order
   * @param rules extra rules on top of its own
   */
  public constructor(names: readonly T[], rules: readonly Rule<never>[] = []) {
    super('choice', rules)

    if (names.length === 0 || names.length > 65536) {
      throw new Error('Choices are invalid')
    }

    if (new Set<string>(names).size !== names.length) {
      throw new Error('Choice is repeated')
    }

    this.names = [...names]
    this.indexes = new Map<string, number>(
      names.map((name: T, index: number): [string, number] => [name, index]),
    )
  }

  /**
   * Whether a field is a choice of any names
   * @param field any field
   */
  public static is(field: FieldType<unknown>): field is ChoiceField<string> {
    return field instanceof ChoiceField
  }

  /**
   * Bytes its index takes on binary wires
   */
  public get width(): 1 | 2 {
    return this.names.length <= 256 ? 1 : 2
  }

  /**
   * A name's index, or -1
   * @param name one of the names
   */
  public indexOf(name: string): number {
    return this.indexes.get(name) ?? -1
  }

  /**
   * The index lookup already refuses anything else
   */
  protected limited(): boolean {
    return false
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return typeof value === 'string' && this.indexes.has(value)
      ? null
      : 'Choice is unknown'
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): ChoiceField<T> {
    return new ChoiceField<T>(this.names, rules)
  }
}
