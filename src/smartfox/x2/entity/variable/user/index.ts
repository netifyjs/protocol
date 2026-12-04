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
 * A value attached to a user
 * @class
 */
export class UserVariable implements Variable {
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
   * Whether other users are kept from seeing it
   */
  public readonly hidden: boolean

  /**
   * @param name its name
   * @param type type code of its value
   * @param value its value, null to delete it
   * @param hidden whether other users are kept from seeing it
   */
  private constructor(
    name: string,
    type: VariableTypeId,
    value: VariableValue,
    hidden: boolean,
  ) {
    this.name = name
    this.type = type
    this.value = value
    this.hidden = hidden
  }

  /**
   * A variable whose type follows from its value
   * @param name its name
   * @param value its value, null to delete it
   * @param hidden whether other users are kept from seeing it
   */
  public static of(
    name: string,
    value: VariableValue,
    hidden = false,
  ): UserVariable {
    return new UserVariable(name, variableTypeOf(value), value, hidden)
  }

  /**
   * A variable with an explicit type code
   * @param name its name
   * @param type type code of its value
   * @param value its value, null to delete it
   * @param hidden whether other users are kept from seeing it
   */
  public static typed(
    name: string,
    type: VariableTypeId,
    value: VariableValue,
    hidden = false,
  ): UserVariable {
    return new UserVariable(name, type, value, hidden)
  }

  /**
   * The variable an array describes
   * @param array one variable as it travelled
   */
  public static fromArray(array: SfsArray): UserVariable {
    const head = readVariable(array)

    return new UserVariable(
      head.name,
      head.type,
      head.value,
      array.getBool(3) ?? false,
    )
  }

  /**
   * Every variable in a list of arrays
   * @param list the arrays, or null
   */
  public static fromList(list: SfsArray | null): UserVariable[] {
    const variables: UserVariable[] = []
    if (list === null) return variables

    for (let index = 0; index < list.size; index++) {
      const array = list.getSfsArray(index)
      if (array !== null) variables.push(UserVariable.fromArray(array))
    }

    return variables
  }

  /**
   * A list of arrays, one per variable
   * @param variables what to write
   */
  public static toList(variables: Iterable<UserVariable>): SfsArray {
    const list = SfsArray.of()
    for (const variable of variables) {
      list.addSfsArray(variable.toArray())
    }

    return list
  }

  /**
   * The four elements as it travels
   */
  public toArray(): SfsArray {
    return writeVariable(this).addBool(this.hidden)
  }
}
