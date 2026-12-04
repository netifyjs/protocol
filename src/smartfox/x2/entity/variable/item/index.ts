import { SfsArray } from '../../../data/array/index.ts'
import {
  readVariable,
  variableTypeOf,
  writeVariable,
  type Variable,
  type VariableTypeId,
  type VariableValue,
} from '../type/index.ts'

/**
 * A value attached to an item in an MMO room
 * @class
 */
export class ItemVariable implements Variable {
  /**
   * Its name
   */
  public readonly name: string

  /**
   * Type code of its value
   */
  public readonly type: VariableTypeId

  /**
   * Its value, null to delete it
   */
  public readonly value: VariableValue

  /**
   * @param name its name
   * @param type type code of its value
   * @param value its value, null to delete it
   */
  private constructor(
    name: string,
    type: VariableTypeId,
    value: VariableValue,
  ) {
    this.name = name
    this.type = type
    this.value = value
  }

  /**
   * A variable whose type follows from its value
   * @param name its name
   * @param value its value, null to delete it
   */
  public static of(name: string, value: VariableValue): ItemVariable {
    return new ItemVariable(name, variableTypeOf(value), value)
  }

  /**
   * A variable with an explicit type code
   * @param name its name
   * @param type type code of its value
   * @param value its value, null to delete it
   */
  public static typed(
    name: string,
    type: VariableTypeId,
    value: VariableValue,
  ): ItemVariable {
    return new ItemVariable(name, type, value)
  }

  /**
   * The variable an array describes
   * @param array one variable as it travelled
   */
  public static fromArray(array: SfsArray): ItemVariable {
    const head = readVariable(array)

    return new ItemVariable(head.name, head.type, head.value)
  }

  /**
   * Every variable in a list of arrays
   * @param list the arrays, or null
   */
  public static fromList(list: SfsArray | null): ItemVariable[] {
    const variables: ItemVariable[] = []
    if (list === null) return variables

    for (let index = 0; index < list.size; index++) {
      const array = list.getSfsArray(index)
      if (array !== null) variables.push(ItemVariable.fromArray(array))
    }

    return variables
  }

  /**
   * A list of arrays, one per variable
   * @param variables what to write
   */
  public static toList(variables: Iterable<ItemVariable>): SfsArray {
    const list = SfsArray.of()
    for (const variable of variables) {
      list.addSfsArray(variable.toArray())
    }

    return list
  }

  /**
   * The three elements as it travels
   */
  public toArray(): SfsArray {
    return writeVariable(this)
  }
}
