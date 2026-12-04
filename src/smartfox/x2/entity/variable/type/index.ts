import { SfsArray } from '../../../data/array/index.ts'
import { SfsObject } from '../../../data/object/index.ts'

/**
 * Type code a variable carries next to its value
 */
export const VariableType = {
  /**
   * No value, which deletes the variable
   */
  NULL: 0,
  /**
   * True or false
   */
  BOOL: 1,
  /**
   * 32 bit integer
   */
  INT: 2,
  /**
   * 64 bit floating point number
   */
  DOUBLE: 3,
  /**
   * Text
   */
  STRING: 4,
  /**
   * Nested object
   */
  OBJECT: 5,
  /**
   * Nested array
   */
  ARRAY: 6,
} as const

/**
 * One of the variable type codes
 */
export type VariableTypeId = (typeof VariableType)[keyof typeof VariableType]

/**
 * What a variable can hold
 */
export type VariableValue =
  null | boolean | number | string | SfsObject | SfsArray

/**
 * What every kind of variable has
 */
export type Variable = {
  /**
   * Its name
   */
  readonly name: string

  /**
   * Type code of its value
   */
  readonly type: VariableTypeId

  /**
   * Its value, null to delete it
   */
  readonly value: VariableValue
}

/**
 * Type code a bare value gets
 * @param value what a variable holds
 */
export const variableTypeOf = (value: VariableValue): VariableTypeId => {
  if (value === null) return VariableType.NULL
  if (typeof value === 'boolean') return VariableType.BOOL
  if (typeof value === 'string') return VariableType.STRING
  if (typeof value === 'number') {
    return Number.isInteger(value) && Math.abs(value) <= 0x7fffffff
      ? VariableType.INT
      : VariableType.DOUBLE
  }

  return value instanceof SfsArray ? VariableType.ARRAY : VariableType.OBJECT
}

/**
 * Name, type code and value read from the front of a variable array
 */
export type VariableHead = {
  /**
   * Its name
   */
  readonly name: string

  /**
   * Type code of its value
   */
  readonly type: VariableTypeId

  /**
   * Its value, null to delete it
   */
  readonly value: VariableValue
}

/**
 * Starts a variable array with the name, type code and value
 * @param variable what to write
 */
export const writeVariable = (variable: Variable): SfsArray => {
  const array = SfsArray.of().addUtfString(variable.name).addByte(variable.type)
  const value = variable.value

  if (variable.type === VariableType.BOOL && typeof value === 'boolean') {
    return array.addBool(value)
  }

  if (variable.type === VariableType.INT && typeof value === 'number') {
    return array.addInt(value)
  }

  if (variable.type === VariableType.DOUBLE && typeof value === 'number') {
    return array.addDouble(value)
  }

  if (variable.type === VariableType.STRING && typeof value === 'string') {
    return array.addUtfString(value)
  }

  if (variable.type === VariableType.OBJECT && value instanceof SfsObject) {
    return array.addSfsObject(value)
  }

  if (variable.type === VariableType.ARRAY && value instanceof SfsArray) {
    return array.addSfsArray(value)
  }

  return array.addNull()
}

/**
 * Reads the name, type code and value a variable array starts with
 * @param array one variable as it travelled
 */
export const readVariable = (array: SfsArray): VariableHead => {
  const name = array.getUtfString(0) ?? ''
  const code = array.getNumber(1) ?? VariableType.NULL
  const found = array.entry(2)?.value ?? null

  const value =
    typeof found === 'boolean' ||
    typeof found === 'number' ||
    typeof found === 'string' ||
    found instanceof SfsObject ||
    found instanceof SfsArray
      ? found
      : typeof found === 'bigint'
        ? Number(found)
        : null
  const type =
    code >= VariableType.NULL && code <= VariableType.ARRAY
      ? (code as VariableTypeId)
      : variableTypeOf(value)

  return { name, type, value }
}
