import {
  type DiffieHellman,
  createDiffieHellman,
  randomBytes,
} from 'node:crypto'

import { EncryptionMethod, type EncryptionMethodId } from '../method/index.ts'
import { PayloadCipher } from '../payload/index.ts'

/**
 * One side of the Diffie-Hellman exchange behind payload encryption
 * @class
 */
export class KeyExchange {
  /**
   * The 768 bit Oakley group 1 prime, big-endian
   */
  public static readonly PRIME: Uint8Array = Buffer.from(
    'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1' +
      '29024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
      'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245' +
      'E485B576625E7EC6F44C42E9A63A3620FFFFFFFFFFFFFFFF',
    'hex',
  )

  /**
   * Base both sides raise to their exponent
   */
  public static readonly GENERATOR: number = 22

  /**
   * Bytes in a random exponent
   */
  private static readonly EXPONENT_SIZE: number = 20

  /**
   * The prime as a number
   */
  private static readonly MODULUS: bigint = KeyExchange.number(
    KeyExchange.PRIME,
  )

  /**
   * Does the arithmetic for every exchange, or null before the first one
   */
  private static shared: DiffieHellman | null = null

  /**
   * This side's private number, big-endian
   */
  private readonly exponent: Uint8Array

  /**
   * This side's public number, big-endian with no leading zero
   */
  private readonly key: Uint8Array

  /**
   * @param exponent this side's private number
   * @param key this side's public number
   */
  private constructor(exponent: Uint8Array, key: Uint8Array) {
    this.exponent = exponent
    this.key = key
  }

  /**
   * An exchange with a fresh 160 bit exponent
   */
  public static generate(): KeyExchange {
    let exponent: Uint8Array

    do {
      exponent = randomBytes(KeyExchange.EXPONENT_SIZE)
      exponent[0] = (exponent[0] ?? 0) & 0x7f
    } while (KeyExchange.number(exponent) < 2n)

    return KeyExchange.of(exponent)
  }

  /**
   * An exchange with a known exponent
   * @param exponent private number, big-endian
   */
  public static of(exponent: Uint8Array): KeyExchange {
    const value = KeyExchange.number(exponent)
    if (value < 2n || value > KeyExchange.MODULUS - 2n) {
      throw new Error('Exponent is out of range')
    }

    const secret = Buffer.from(KeyExchange.minimal(exponent))
    const group = KeyExchange.group(secret)

    return new KeyExchange(
      secret,
      Buffer.from(KeyExchange.minimal(group.generateKeys())),
    )
  }

  /**
   * The group loaded with one side's exponent
   * @param exponent private number, big-endian
   */
  private static group(exponent: Uint8Array): DiffieHellman {
    KeyExchange.shared ??= createDiffieHellman(
      Buffer.from(KeyExchange.PRIME),
      Buffer.from([KeyExchange.GENERATOR]),
    )
    KeyExchange.shared.setPrivateKey(Buffer.from(exponent))

    return KeyExchange.shared
  }

  /**
   * A big-endian unsigned number
   * @param bytes digits, leading zeros allowed
   */
  private static number(bytes: Uint8Array): bigint {
    const digits = Buffer.from(bytes).toString('hex')

    return digits === '' ? 0n : BigInt(`0x${digits}`)
  }

  /**
   * The same number without leading zero bytes
   * @param bytes big-endian digits
   */
  private static minimal(bytes: Uint8Array): Uint8Array {
    let start = 0

    while (start < bytes.length && bytes[start] === 0) {
      start += 1
    }

    return bytes.subarray(start)
  }

  /**
   * Why a public key can't be used, or null
   * @param key big-endian unsigned number
   */
  private static refusal(key: Uint8Array): string | null {
    const value = KeyExchange.number(key)
    if (value < 2n) return 'Public key is too small'
    if (value >= KeyExchange.MODULUS - 1n) return 'Public key is too large'

    return null
  }

  /**
   * This side's public key, big-endian with no leading zero
   */
  public publicKey(): Uint8Array {
    return this.key
  }

  /**
   * The shared secret, big-endian with no leading zero
   * @param key public key of the other side
   */
  public secret(key: Uint8Array): Uint8Array {
    const reason = KeyExchange.refusal(key)
    if (reason !== null) throw new Error(reason)

    try {
      return KeyExchange.minimal(
        KeyExchange.group(this.exponent).computeSecret(
          Buffer.from(KeyExchange.minimal(key)),
        ),
      )
    } catch (cause) {
      throw new Error('Key exchange failed', { cause })
    }
  }

  /**
   * The payload cipher both sides end up with
   * @param key public key of the other side
   * @param method hash and padding the client asked for
   */
  public cipher(
    key: Uint8Array,
    method: EncryptionMethodId = EncryptionMethod.SHA256_PKCS7,
  ): PayloadCipher {
    return PayloadCipher.exchanged(this.secret(key), method)
  }
}
