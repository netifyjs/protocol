import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'

import type { DatagramSeal } from '../../seal/index.ts'
import { EncryptionData } from '../data/index.ts'

/**
 * Datagram encryption with AES-256-CBC and HMAC-SHA256, modes 10 and 11
 * @class
 */
export class HmacDatagramSeal implements DatagramSeal {
  /**
   * Clear bytes at the front of an encrypted datagram
   */
  public static readonly HEADER_SIZE: number = 7

  /**
   * Bytes of the vector in front of the ciphertext
   */
  public static readonly VECTOR_SIZE: number = 16

  /**
   * Bytes of the MAC at the end
   */
  public static readonly MAC_SIZE: number = 32

  /**
   * Bytes in an AES block
   */
  private static readonly BLOCK_SIZE: number = 16

  /**
   * Key the cipher uses
   */
  private readonly encryptionSecret: Uint8Array

  /**
   * Key the MAC uses
   */
  private readonly authSecret: Uint8Array

  /**
   * @param encryptionSecret key the cipher uses
   * @param authSecret key the MAC uses
   */
  public constructor(encryptionSecret: Uint8Array, authSecret: Uint8Array) {
    if (
      encryptionSecret.length !== EncryptionData.SECRET_SIZE ||
      authSecret.length !== EncryptionData.SECRET_SIZE
    ) {
      throw new Error('Secret is the wrong length')
    }

    this.encryptionSecret = Uint8Array.from(encryptionSecret)
    this.authSecret = Uint8Array.from(authSecret)
  }

  /**
   * Vector, ciphertext and MAC for one datagram
   * @param header the seven clear bytes
   * @param block command count, sent time and commands
   */
  public seal(header: Uint8Array, block: Uint8Array): Uint8Array {
    const vector = randomBytes(HmacDatagramSeal.VECTOR_SIZE)
    const cipher = createCipheriv('aes-256-cbc', this.encryptionSecret, vector)

    const body = Buffer.concat([vector, cipher.update(block), cipher.final()])
    return Buffer.concat([body, this.mac(header, body)])
  }

  /**
   * The block inside an encrypted datagram, or null
   * @param datagram everything that arrived, clear header included
   */
  public open(datagram: Uint8Array): Uint8Array | null {
    const end = datagram.length - HmacDatagramSeal.MAC_SIZE
    const start = HmacDatagramSeal.HEADER_SIZE + HmacDatagramSeal.VECTOR_SIZE
    const size = end - start
    if (size <= 0 || size % HmacDatagramSeal.BLOCK_SIZE !== 0) return null

    const expected = this.mac(
      datagram.subarray(0, HmacDatagramSeal.HEADER_SIZE),
      datagram.subarray(HmacDatagramSeal.HEADER_SIZE, end),
    )
    if (!timingSafeEqual(expected, datagram.subarray(end))) return null

    const decipher = createDecipheriv(
      'aes-256-cbc',
      this.encryptionSecret,
      datagram.subarray(HmacDatagramSeal.HEADER_SIZE, start),
    )

    try {
      return Buffer.concat([
        decipher.update(datagram.subarray(start, end)),
        decipher.final(),
      ])
    } catch {
      return null
    }
  }

  /**
   * MAC over the clear header and what follows it
   * @param header the seven clear bytes
   * @param body vector and ciphertext
   */
  private mac(header: Uint8Array, body: Uint8Array): Uint8Array {
    return createHmac('sha256', this.authSecret)
      .update(header)
      .update(body)
      .digest()
  }
}
