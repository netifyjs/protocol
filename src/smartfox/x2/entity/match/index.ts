import { SfsArray } from '../../data/array/index.ts'

/**
 * How a condition is joined to the one before it
 */
export type MatchLogic = 'AND' | 'OR'

/**
 * Kind of value a condition compares
 */
export const MatchType = {
  /**
   * True or false
   */
  BOOL: 0,
  /**
   * Any number
   */
  NUMBER: 1,
  /**
   * Text
   */
  STRING: 2,
} as const

/**
 * One comparison in an expression
 */
export type MatchCondition = {
  /**
   * How it joins the one before it, null for the first
   */
  readonly logic: MatchLogic | null

  /**
   * Variable name or property constant to look up
   */
  readonly name: string

  /**
   * Kind of value it compares
   */
  readonly type: number

  /**
   * Comparison symbol
   */
  readonly symbol: string

  /**
   * What the looked up value is compared against
   */
  readonly value: boolean | number | string
}

/**
 * Looks up a variable or property on a room or user
 */
export type MatchResolver = (
  name: string,
) => boolean | number | string | null | undefined

/**
 * A chain of conditions that picks rooms or users
 * @class
 */
export class MatchExpression {
  /**
   * The conditions in the order they were chained
   */
  public readonly conditions: readonly MatchCondition[]

  /**
   * @param conditions the conditions in the order they were chained
   */
  private constructor(conditions: readonly MatchCondition[]) {
    this.conditions = conditions
  }

  /**
   * An expression from conditions that are already built
   * @param conditions the conditions in the order they were chained
   */
  public static of(conditions: readonly MatchCondition[]): MatchExpression {
    return new MatchExpression(conditions)
  }

  /**
   * An expression with one condition
   * @param name variable name or property constant to look up
   * @param symbol comparison symbol
   * @param value what the looked up value is compared against
   */
  public static where(
    name: string,
    symbol: string,
    value: boolean | number | string,
  ): MatchExpression {
    return new MatchExpression([
      MatchExpression.condition(null, name, symbol, value),
    ])
  }

  /**
   * Builds one condition
   * @param logic how it joins the one before it, or null
   * @param name variable name or property constant to look up
   * @param symbol comparison symbol
   * @param value what the looked up value is compared against
   */
  private static condition(
    logic: MatchLogic | null,
    name: string,
    symbol: string,
    value: boolean | number | string,
  ): MatchCondition {
    const type =
      typeof value === 'boolean'
        ? MatchType.BOOL
        : typeof value === 'number'
          ? MatchType.NUMBER
          : MatchType.STRING

    return { logic, name, type, symbol, value }
  }

  /**
   * A longer expression that also needs this condition
   * @param name variable name or property constant to look up
   * @param symbol comparison symbol
   * @param value what the looked up value is compared against
   */
  public and(
    name: string,
    symbol: string,
    value: boolean | number | string,
  ): MatchExpression {
    return new MatchExpression([
      ...this.conditions,
      MatchExpression.condition('AND', name, symbol, value),
    ])
  }

  /**
   * A longer expression that this condition alone also satisfies
   * @param name variable name or property constant to look up
   * @param symbol comparison symbol
   * @param value what the looked up value is compared against
   */
  public or(
    name: string,
    symbol: string,
    value: boolean | number | string,
  ): MatchExpression {
    return new MatchExpression([
      ...this.conditions,
      MatchExpression.condition('OR', name, symbol, value),
    ])
  }

  /**
   * Whether a room or user satisfies the chain, read left to right
   * @param resolve looks up a variable or property
   */
  public matches(resolve: MatchResolver): boolean {
    let result = true

    for (const condition of this.conditions) {
      const passed = this.passes(condition, resolve(condition.name))
      if (condition.logic === null) result = passed
      else if (condition.logic === 'AND') result = result && passed
      else result = result || passed
    }

    return result
  }

  /**
   * Whether one looked up value satisfies one condition
   * @param condition the comparison
   * @param found what the lookup returned
   */
  private passes(
    condition: MatchCondition,
    found: boolean | number | string | null | undefined,
  ): boolean {
    if (found === null || found === undefined) return false

    const wanted = condition.value
    switch (condition.symbol) {
      case '==':
        return found === wanted
      case '!=':
        return found !== wanted
      case '>':
        return found > wanted
      case '>=':
        return found >= wanted
      case '<':
        return found < wanted
      case '<=':
        return found <= wanted
      case 'contains':
        return String(found).includes(String(wanted))
      case 'startsWith':
        return String(found).startsWith(String(wanted))
      case 'endsWith':
        return String(found).endsWith(String(wanted))
      default:
        return false
    }
  }

  /**
   * The expression a list of condition arrays describes
   * @param list one array of five per condition
   */
  public static fromArray(list: SfsArray): MatchExpression {
    const conditions: MatchCondition[] = []

    for (let index = 0; index < list.size; index++) {
      const array = list.getSfsArray(index)
      if (array === null) continue

      const logic = array.getUtfString(0)
      const found = array.entry(4)?.value
      conditions.push({
        logic: logic === 'AND' || logic === 'OR' ? logic : null,
        name: array.getUtfString(1) ?? '',
        type: array.getNumber(2) ?? MatchType.STRING,
        symbol: array.getUtfString(3) ?? '',
        value:
          typeof found === 'boolean' ||
          typeof found === 'number' ||
          typeof found === 'string'
            ? found
            : '',
      })
    }

    return new MatchExpression(conditions)
  }

  /**
   * The expression as it travels
   */
  public toArray(): SfsArray {
    const list = SfsArray.of()

    for (const condition of this.conditions) {
      const array = SfsArray.of()
      if (condition.logic === null) array.addNull()
      else array.addUtfString(condition.logic)

      array
        .addUtfString(condition.name)
        .addByte(condition.type)
        .addUtfString(condition.symbol)
      if (typeof condition.value === 'boolean') array.addBool(condition.value)
      else if (typeof condition.value === 'number') {
        array.addDouble(condition.value)
      } else array.addUtfString(condition.value)

      list.addSfsArray(array)
    }

    return list
  }
}
