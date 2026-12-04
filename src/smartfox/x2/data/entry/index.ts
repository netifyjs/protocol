import type { SfsArray } from '../array/index.ts'
import type { SfsObject } from '../object/index.ts'
import type { DataTypeId } from '../type/index.ts'

/**
 * Anything an object or array can hold
 */
export type SfsData =
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | readonly boolean[]
  | readonly number[]
  | readonly bigint[]
  | readonly string[]
  | SfsArray
  | SfsObject

/**
 * A value together with how it goes on the wire
 */
export type SfsEntry = {
  /**
   * Wire id of the value's kind
   */
  readonly type: DataTypeId

  /**
   * The value itself
   */
  readonly value: SfsData
}
