/**
 * Encryption a client asks the Name Server for
 */
export const EncryptionMode = {
  /**
   * Single operations, on demand
   */
  PAYLOAD: 0,

  /**
   * Whole datagrams with CBC and a MAC
   */
  DATAGRAM: 10,

  /**
   * The same with shifted sequence numbers
   */
  DATAGRAM_RANDOM_SEQUENCE: 11,

  /**
   * GCM datagrams, an unused number
   */
  DATAGRAM_GCM_RANDOM_SEQUENCE: 12,

  /**
   * GCM datagrams with shifted sequence numbers
   */
  DATAGRAM_GCM: 13,
} as const

/**
 * One of the encryption modes
 */
export type EncryptionModeId =
  (typeof EncryptionMode)[keyof typeof EncryptionMode]
