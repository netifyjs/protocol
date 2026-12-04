/**
 * Every type a Photon value can have, whatever the protocol version
 */
export const Kind = {
  /**
   * Element type of an empty array of arrays
   */
  UNKNOWN: 0,

  /**
   * Any value, each one carrying its own type
   */
  ANY: 1,

  /**
   * Nothing
   */
  NULL: 2,

  /**
   * True or false
   */
  BOOL: 3,

  /**
   * Unsigned 8 bit integer
   */
  BYTE: 4,

  /**
   * Signed 16 bit integer
   */
  SHORT: 5,

  /**
   * Signed 32 bit integer
   */
  INT: 6,

  /**
   * Signed 64 bit integer
   */
  LONG: 7,

  /**
   * 32 bit floating point number
   */
  FLOAT: 8,

  /**
   * 64 bit floating point number
   */
  DOUBLE: 9,

  /**
   * Text
   */
  STRING: 10,

  /**
   * Raw bytes
   */
  BYTES: 11,

  /**
   * List of one element type
   */
  ARRAY: 12,

  /**
   * Table of typed keys and typed values
   */
  HASHTABLE: 13,

  /**
   * Table with one declared key type and one declared value type
   */
  DICTIONARY: 14,

  /**
   * Bytes of a type the game registered
   */
  CUSTOM: 15,

  /**
   * Nested operation request
   */
  REQUEST: 16,

  /**
   * Nested operation response
   */
  RESPONSE: 17,

  /**
   * Nested event
   */
  EVENT: 18,
} as const

/**
 * One of the kinds
 */
export type KindId = (typeof Kind)[keyof typeof Kind]
