import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'

import { EncryptionData } from '../../data/index.ts'
import type { TokenCodec } from '../codec/index.ts'
import type { AuthToken } from '../record/index.ts'

/**
 * Tokens as base64 of a version byte, vector, AES-256-CBC ciphertext and HMAC-SHA256
 * @class
 */
export class SealedTokenCodec implements TokenCodec {
  /**
   * First byte of every sealed token
   */
  public static readonly VERSION: number = 2

  /**
   * Version of the fields inside
   */
  private static readonly BODY_VERSION: number = 1

  /**
   * Bytes of the vector after the version byte
   */
  private static readonly VECTOR_SIZE: number = 16

  /**
   * Bytes of the MAC at the end
   */
  private static readonly MAC_SIZE: number = 32

  /**
   * Property that marks a byte array in the body
   */
  private static readonly BYTES: string = '$bytes'

  /**
   * Key the cipher uses
   */
  private readonly encryptionKey: Uint8Array

  /**
   * Key the MAC uses
   */
  private readonly authKey: Uint8Array

  /**
   * @param tokenKey text every server of the cluster encrypts with
   * @param hmacKey text every server of the cluster signs with
   */
  public constructor(tokenKey: string, hmacKey: string) {
    if (tokenKey === '' || hmacKey === '') {
      throw new Error('Token key is missing')
    }

    this.encryptionKey = createHash('sha256').update(tokenKey).digest()
    this.authKey = createHash('sha256').update(hmacKey).digest()
  }

  /**
   * A value with byte arrays and maps turned into JSON shapes
   * @param value anything a token holds
   */
  private static plain(value: unknown): unknown {
    if (value instanceof Uint8Array) {
      return {
        [SealedTokenCodec.BYTES]: Buffer.from(value).toString('base64'),
      }
    }

    if (Array.isArray(value)) {
      return value.map<unknown>((item: unknown): unknown =>
        SealedTokenCodec.plain(item),
      )
    }

    if (value instanceof Map) {
      return SealedTokenCodec.plain(Object.fromEntries<unknown>(value))
    }

    if (SealedTokenCodec.record(value)) {
      return Object.fromEntries<unknown>(
        Object.entries<unknown>(value).map<[string, unknown]>(
          ([key, item]: [string, unknown]): [string, unknown] => [
            key,
            SealedTokenCodec.plain(item),
          ],
        ),
      )
    }

    return value
  }

  /**
   * Puts byte arrays back while JSON is parsed
   * @param _key property being read
   * @param value what JSON held there
   */
  private static revive(_key: string, value: unknown): unknown {
    if (!SealedTokenCodec.record(value)) return value

    const encoded = value[SealedTokenCodec.BYTES]
    if (typeof encoded !== 'string' || Object.keys(value).length !== 1) {
      return value
    }

    return Uint8Array.from(Buffer.from(encoded, 'base64'))
  }

  /**
   * Whether a value is an object with named properties
   * @param value anything
   */
  private static record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  /**
   * A string, or null
   * @param value what the body held
   */
  private static text(value: unknown): string | null {
    return typeof value === 'string' ? value : null
  }

  /**
   * The fields of a token as bytes
   * @param token what to write
   */
  private static pack(token: AuthToken): Uint8Array {
    const body = SealedTokenCodec.plain({
      ...token,
      version: SealedTokenCodec.BODY_VERSION,
      encryptionData:
        token.encryptionData === null
          ? null
          : Object.fromEntries<number | Uint8Array>(
              token.encryptionData.entries(),
            ),
    })

    try {
      return Buffer.from(JSON.stringify(body))
    } catch (cause) {
      throw new Error('Token holds a value JSON cannot carry', { cause })
    }
  }

  /**
   * The token written in some bytes, or null
   * @param bytes decrypted body
   */
  private static unpack(bytes: Uint8Array): AuthToken | null {
    const body: unknown = JSON.parse(
      Buffer.from(bytes).toString(),
      (key: string, value: unknown): unknown =>
        SealedTokenCodec.revive(key, value),
    )
    if (!SealedTokenCodec.record(body)) return null
    if (body['version'] !== SealedTokenCodec.BODY_VERSION) return null

    const expireAt = body['expireAt']
    const flags = body['flags']
    const finalExpireAt = body['finalExpireAt']
    if (
      typeof expireAt !== 'number' ||
      typeof flags !== 'number' ||
      typeof finalExpireAt !== 'number'
    ) {
      return null
    }

    const secrets = body['encryptionData']
    const encryptionData = SealedTokenCodec.record(secrets)
      ? EncryptionData.parse(
          new Map<number, unknown>(
            Object.entries<unknown>(secrets).map<[number, unknown]>(
              ([key, value]: [string, unknown]): [number, unknown] => [
                Number(key),
                value,
              ],
            ),
          ),
        )
      : null
    if (secrets !== null && encryptionData === null) return null

    const cookie = body['authCookie']
    const provider = body['customAuthProvider']

    return {
      expireAt,
      applicationId: SealedTokenCodec.text(body['applicationId']),
      applicationVersion: SealedTokenCodec.text(body['applicationVersion']),
      userId: SealedTokenCodec.text(body['userId']),
      authCookie: SealedTokenCodec.record(cookie) ? cookie : null,
      sessionId: SealedTokenCodec.text(body['sessionId']),
      flags,
      encryptionData,
      finalExpireAt,
      issuer: SealedTokenCodec.text(body['issuer']),
      customAuthProvider: typeof provider === 'number' ? provider : null,
      noTokenAuthOnMaster: body['noTokenAuthOnMaster'] === true,
    }
  }

  /**
   * A token as base64 text
   * @param token what to seal
   */
  public seal(token: AuthToken): string {
    return Buffer.from(this.sealBytes(token)).toString('base64')
  }

  /**
   * The token behind a base64 text, or null
   * @param text what a client sent back
   */
  public open(text: string): AuthToken | null {
    return this.openBytes(Buffer.from(text, 'base64'))
  }

  /**
   * A token in its binary form
   * @param token what to seal
   */
  public sealBytes(token: AuthToken): Uint8Array {
    const vector = randomBytes(SealedTokenCodec.VECTOR_SIZE)
    const cipher = createCipheriv('aes-256-cbc', this.encryptionKey, vector)

    const body = Buffer.concat([
      Buffer.from([SealedTokenCodec.VERSION]),
      vector,
      cipher.update(SealedTokenCodec.pack(token)),
      cipher.final(),
    ])
    return Buffer.concat([body, this.mac(body)])
  }

  /**
   * The token behind a binary form, or null
   * @param bytes what a client sent back
   */
  public openBytes(bytes: Uint8Array): AuthToken | null {
    const start = 1 + SealedTokenCodec.VECTOR_SIZE
    const end = bytes.length - SealedTokenCodec.MAC_SIZE
    if (end <= start || bytes[0] !== SealedTokenCodec.VERSION) return null

    const expected = this.mac(bytes.subarray(0, end))
    if (!timingSafeEqual(expected, bytes.subarray(end))) return null

    const decipher = createDecipheriv(
      'aes-256-cbc',
      this.encryptionKey,
      bytes.subarray(1, start),
    )

    try {
      return SealedTokenCodec.unpack(
        Buffer.concat([
          decipher.update(bytes.subarray(start, end)),
          decipher.final(),
        ]),
      )
    } catch {
      return null
    }
  }

  /**
   * MAC over the version byte, vector and ciphertext
   * @param body everything in front of the MAC
   */
  private mac(body: Uint8Array): Uint8Array {
    return createHmac('sha256', this.authKey).update(body).digest()
  }
}
