/**
 * How a shared secret becomes a key, by the mode number of the exchange
 */
export const EncryptionMethod = {
  /**
   * SHA-256 of the secret, PKCS7 padding
   */
  SHA256_PKCS7: 0,

  /**
   * MD5 of the secret, ISO 10126 padding
   */
  MD5_ISO10126: 1,
} as const

/**
 * One of the key derivations
 */
export type EncryptionMethodId =
  (typeof EncryptionMethod)[keyof typeof EncryptionMethod]
