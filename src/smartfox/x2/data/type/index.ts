/**
 * Wire id of every kind of value an object or array can hold
 */
export const DataType = {
  /**
   * Nothing
   */
  NULL: 0,
  /**
   * True or false
   */
  BOOL: 1,
  /**
   * Signed 8 bit integer
   */
  BYTE: 2,
  /**
   * Signed 16 bit integer
   */
  SHORT: 3,
  /**
   * Signed 32 bit integer
   */
  INT: 4,
  /**
   * Signed 64 bit integer
   */
  LONG: 5,
  /**
   * 32 bit floating point number
   */
  FLOAT: 6,
  /**
   * 64 bit floating point number
   */
  DOUBLE: 7,
  /**
   * Text of up to 32767 bytes
   */
  UTF_STRING: 8,
  /**
   * List of booleans
   */
  BOOL_ARRAY: 9,
  /**
   * Raw bytes
   */
  BYTE_ARRAY: 10,
  /**
   * List of 16 bit integers
   */
  SHORT_ARRAY: 11,
  /**
   * List of 32 bit integers
   */
  INT_ARRAY: 12,
  /**
   * List of 64 bit integers
   */
  LONG_ARRAY: 13,
  /**
   * List of 32 bit floating point numbers
   */
  FLOAT_ARRAY: 14,
  /**
   * List of 64 bit floating point numbers
   */
  DOUBLE_ARRAY: 15,
  /**
   * List of texts
   */
  UTF_STRING_ARRAY: 16,
  /**
   * Nested array
   */
  SFS_ARRAY: 17,
  /**
   * Nested object
   */
  SFS_OBJECT: 18,
  /**
   * Class instance, travels as a nested object
   */
  CLASS: 19,
  /**
   * Text of up to 2 GB
   */
  TEXT: 20,
} as const

/**
 * One of the wire ids
 */
export type DataTypeId = (typeof DataType)[keyof typeof DataType]
