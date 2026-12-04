/**
 * Anything SmartFoxServer's object format can carry
 */
export type ObjectValue =
  string | number | boolean | null | ObjectValue[] | ObjectRecord

/**
 * An object with string keys
 */
export type ObjectRecord = {
  [key: string]: ObjectValue
}
