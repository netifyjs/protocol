import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/**
 * The AES key and vector one connection encrypts with
 * @class
 */
export class PacketCipher {
  /**
   * Length of the key and of the vector in bytes
   */
  private static readonly size: number = 16

  /**
   * The 128 bit key
   */
  private readonly key: Uint8Array

  /**
   * Vector every packet starts from
   */
  private readonly vector: Uint8Array

  /**
   * @param key the 128 bit key
   * @param vector vector every packet starts from
   */
  private constructor(key: Uint8Array, vector: Uint8Array) {
    this.key = key
    this.vector = vector
  }

  /**
   * A cipher with a fresh random key
   */
  public static generate(): PacketCipher {
    return new PacketCipher(
      randomBytes(PacketCipher.size),
      randomBytes(PacketCipher.size),
    )
  }

  /**
   * The cipher a client gets from the server's reply
   * @param secret base64 of the key followed by the vector
   */
  public static parse(secret: string): PacketCipher {
    const bytes = Buffer.from(secret, 'base64')
    if (bytes.length !== PacketCipher.size * 2) {
      throw new Error('Secret is invalid')
    }

    return new PacketCipher(
      bytes.subarray(0, PacketCipher.size),
      bytes.subarray(PacketCipher.size),
    )
  }

  /**
   * Base64 of the key followed by the vector
   */
  public secret(): string {
    return Buffer.concat([this.key, this.vector]).toString('base64')
  }

  /**
   * A payload as ciphertext
   * @param payload what to hide
   */
  public encrypt(payload: Uint8Array): Uint8Array {
    const cipher = createCipheriv('aes-128-cbc', this.key, this.vector)

    return Buffer.concat([cipher.update(payload), cipher.final()])
  }

  /**
   * The payload behind a ciphertext
   * @param payload what arrived
   */
  public decrypt(payload: Uint8Array): Uint8Array {
    const decipher = createDecipheriv('aes-128-cbc', this.key, this.vector)

    try {
      return Buffer.concat([decipher.update(payload), decipher.final()])
    } catch (cause) {
      throw new Error('Decryption failed', { cause })
    }
  }
}
