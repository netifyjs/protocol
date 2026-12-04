/**
 * What a room or user variable can hold, null to delete it
 */
export type VariableValue = string | number | boolean | null

/**
 * Variables by name
 */
export type VariableMap = Map<string, VariableValue>

/**
 * A room variable as a client sets it
 */
export type RoomVariable = {
  /**
   * Its name
   */
  readonly name: string

  /**
   * Its value, null to delete it
   */
  readonly value: VariableValue

  /**
   * Whether only its owner can change it
   */
  readonly locked: boolean

  /**
   * Whether it outlives its owner
   */
  readonly persistent: boolean
}
