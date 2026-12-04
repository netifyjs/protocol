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
 * A value attached to a room
 * @class
 */
export class RoomVariable implements Variable {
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
   * Whether only its owner can change it
   */
  public readonly hidden: boolean

  /**
   * Whether it stays after its owner leaves the room
   */
  public readonly persistent: boolean

  /**
   * @param name its name
   * @param type type code of its value
   * @param value its value, null to delete it
   * @param hidden whether only its owner can change it
   * @param persistent whether it stays after its owner leaves the room
   */
  private constructor(
    name: string,
    type: VariableTypeId,
    value: VariableValue,
    hidden: boolean,
    persistent: boolean,
  ) {
    this.name = name
    this.type = type
    this.value = value
    this.hidden = hidden
    this.persistent = persistent
  }

  /**
   * A variable whose type follows from its value
   * @param name its name
   * @param value its value, null to delete it
   * @param hidden whether only its owner can change it
   * @param persistent whether it stays after its owner leaves the room
   */
  public static of(
    name: string,
    value: VariableValue,
    hidden = false,
    persistent = false,
  ): RoomVariable {
    return new RoomVariable(
      name,
      variableTypeOf(value),
      value,
      hidden,
      persistent,
    )
  }

  /**
   * A variable with an explicit type code
   * @param name its name
   * @param type type code of its value
   * @param value its value, null to delete it
   * @param hidden whether only its owner can change it
   * @param persistent whether it stays after its owner leaves the room
   */
  public static typed(
    name: string,
    type: VariableTypeId,
    value: VariableValue,
    hidden = false,
    persistent = false,
  ): RoomVariable {
    return new RoomVariable(name, type, value, hidden, persistent)
  }

  /**
   * The variable an array describes
   * @param array one variable as it travelled
   */
  public static fromArray(array: SfsArray): RoomVariable {
    const head = readVariable(array)

    return new RoomVariable(
      head.name,
      head.type,
      head.value,
      array.getBool(3) ?? false,
      array.getBool(4) ?? false,
    )
  }

  /**
   * Every variable in a list of arrays
   * @param list the arrays, or null
   */
  public static fromList(list: SfsArray | null): RoomVariable[] {
    const variables: RoomVariable[] = []
    if (list === null) return variables

    for (let index = 0; index < list.size; index++) {
      const array = list.getSfsArray(index)
      if (array !== null) variables.push(RoomVariable.fromArray(array))
    }

    return variables
  }

  /**
   * A list of arrays, one per variable
   * @param variables what to write
   */
  public static toList(variables: Iterable<RoomVariable>): SfsArray {
    const list = SfsArray.of()
    for (const variable of variables) {
      list.addSfsArray(variable.toArray())
    }

    return list
  }

  /**
   * The five elements as it travels
   */
  public toArray(): SfsArray {
    return writeVariable(this).addBool(this.hidden).addBool(this.persistent)
  }
}
