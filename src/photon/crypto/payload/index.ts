import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto'

import { EncryptionMethod, type EncryptionMethodId } from '../method/index.ts'

/**
 * AES in CBC mode with a zero vector, as single messages are encrypted
 * @class
 */
export class PayloadCipher {
  /**
   * Bit of the message type byte that marks an encrypted body
   */
  public static readonly FLAG: number = 0x80

  /**
   * Bytes of a message that always stay clear
   */
  public static readonly HEADER_SIZE: number = 2

  /**
   * Bytes in an AES block
   */
  private static readonly BLOCK_SIZE: number = 16

  /**
   * The vector every message starts from
   */
  private static readonly VECTOR: Uint8Array = new Uint8Array(
    PayloadCipher.BLOCK_SIZE,
  )

  /**
   * The AES key
   */
  private readonly key: Uint8Array

  /**
   * OpenSSL name of the cipher
   */
  private readonly algorithm: string

  /**
   * Whether padding is PKCS7
   */
  private readonly standard: boolean

  /**
   * @param key the AES key
   * @param standard whether padding is PKCS7
   */
  private constructor(key: Uint8Array, standard: boolean) {
    this.key = key
    this.algorithm = `aes-${String(key.length * 8)}-cbc`
    this.standard = standard
  }

  /**
   * A cipher for a ready 256 bit key
   * @param key the AES key
   */
  public static of(key: Uint8Array): PayloadCipher {
    if (key.length !== 32) throw new Error('Key is the wrong length')

    return new PayloadCipher(Uint8Array.from(key), true)
  }

  /**
   * The cipher that follows a Diffie-Hellman exchange
   * @param secret shared secret, big-endian with no leading zero
   * @param method hash and padding the client asked for
   */
  public static exchanged(
    secret: Uint8Array,
    method: EncryptionMethodId = EncryptionMethod.SHA256_PKCS7,
  ): PayloadCipher {
    if (method === EncryptionMethod.MD5_ISO10126) {
      return new PayloadCipher(createHash('md5').update(secret).digest(), false)
    }

    return new PayloadCipher(createHash('sha256').update(secret).digest(), true)
  }

  /**
   * The cipher of a connection that authenticated once
   * @param secret first secret of the encryption data
   */
  public static issued(secret: Uint8Array): PayloadCipher {
    return PayloadCipher.of(secret)
  }

  /**
   * A body as ciphertext
   * @param payload everything after the message header
   */
  public encrypt(payload: Uint8Array): Uint8Array {
    const cipher = createCipheriv(
      this.algorithm,
      this.key,
      PayloadCipher.VECTOR,
    )
    cipher.setAutoPadding(this.standard)

    const padded = this.standard ? payload : PayloadCipher.pad(payload)
    return Buffer.concat([cipher.update(padded), cipher.final()])
  }

  /**
   * The body behind a ciphertext
   * @param payload everything after the message header
   */
  public decrypt(payload: Uint8Array): Uint8Array {
    const decipher = createDecipheriv(
      this.algorithm,
      this.key,
      PayloadCipher.VECTOR,
    )
    decipher.setAutoPadding(this.standard)

    try {
      const padded = Buffer.concat([decipher.update(payload), decipher.final()])

      return this.standard ? padded : PayloadCipher.trim(padded)
    } catch (cause) {
      throw new Error('Decryption failed', { cause })
    }
  }

  /**
   * A whole message with its body encrypted and the flag set
   * @param message magic byte, type byte and clear body
   */
  public seal(message: Uint8Array): Uint8Array {
    const header = Buffer.from(message.subarray(0, PayloadCipher.HEADER_SIZE))
    header[1] = (header[1] ?? 0) | PayloadCipher.FLAG

    return Buffer.concat([
      header,
      this.encrypt(message.subarray(PayloadCipher.HEADER_SIZE)),
    ])
  }

  /**
   * A whole message with a clear body and the flag gone
   * @param message magic byte, type byte and body
   */
  public open(message: Uint8Array): Uint8Array {
    const type = message[1] ?? 0
    if ((type & PayloadCipher.FLAG) === 0) return message

    const header = Buffer.from(message.subarray(0, PayloadCipher.HEADER_SIZE))
    header[1] = type & ~PayloadCipher.FLAG

    return Buffer.concat([
      header,
      this.decrypt(message.subarray(PayloadCipher.HEADER_SIZE)),
    ])
  }

  /**
   * A body with ISO 10126 padding added
   * @param payload what to pad
   */
  private static pad(payload: Uint8Array): Uint8Array {
    const size =
      PayloadCipher.BLOCK_SIZE - (payload.length % PayloadCipher.BLOCK_SIZE)
    const filler = randomBytes(size)
    filler[size - 1] = size

    return Buffer.concat([payload, filler])
  }

  /**
   * A body with ISO 10126 padding removed
   * @param padded decrypted blocks
   */
  private static trim(padded: Uint8Array): Uint8Array {
    const size = padded[padded.length - 1] ?? 0
    if (size < 1 || size > PayloadCipher.BLOCK_SIZE || size > padded.length) {
      throw new Error('Padding is invalid')
    }

    return padded.subarray(0, padded.length - size)
  }
}
