import { randomBytes } from 'node:crypto'

import { EncryptionMode } from '../mode/index.ts'

/**
 * Keys of the encryption data dictionary
 */
export const EncryptionDataKey = {
  /**
   * The encryption mode, a byte
   */
  MODE: 0,

  /**
   * Secret the cipher uses
   */
  SECRET1: 1,

  /**
   * Secret the MAC uses
   */
  SECRET2: 2,
} as const

/**
 * Mode and secrets a Name Server hands to a client and seals into its token
 * @class
 */
export class EncryptionData {
  /**
   * Bytes in every secret
   */
  public static readonly SECRET_SIZE: number = 32

  /**
   * One of the encryption modes
   */
  public readonly mode: number

  /**
   * Secret the cipher uses
   */
  public readonly encryptionSecret: Uint8Array

  /**
   * Secret the MAC uses, or null
   */
  public readonly authSecret: Uint8Array | null

  /**
   * @param mode one of the encryption modes
   * @param encryptionSecret secret the cipher uses
   * @param authSecret secret the MAC uses, or null
   */
  private constructor(
    mode: number,
    encryptionSecret: Uint8Array,
    authSecret: Uint8Array | null,
  ) {
    this.mode = mode
    this.encryptionSecret = encryptionSecret
    this.authSecret = authSecret
  }

  /**
   * Fresh data for payload encryption
   */
  public static payload(): EncryptionData {
    return new EncryptionData(
      EncryptionMode.PAYLOAD,
      randomBytes(EncryptionData.SECRET_SIZE),
      null,
    )
  }

  /**
   * Fresh data for datagram encryption with CBC and a MAC
   */
  public static datagram(): EncryptionData {
    return new EncryptionData(
      EncryptionMode.DATAGRAM,
      randomBytes(EncryptionData.SECRET_SIZE),
      randomBytes(EncryptionData.SECRET_SIZE),
    )
  }

  /**
   * Fresh data for datagram encryption with shifted sequence numbers
   */
  public static randomised(): EncryptionData {
    return new EncryptionData(
      EncryptionMode.DATAGRAM_RANDOM_SEQUENCE,
      randomBytes(EncryptionData.SECRET_SIZE),
      randomBytes(EncryptionData.SECRET_SIZE),
    )
  }

  /**
   * Fresh data for a mode a client asked for, or null
   * @param mode number the client sent
   */
  public static generate(mode: number): EncryptionData | null {
    if (mode === EncryptionMode.PAYLOAD) return EncryptionData.payload()
    if (mode === EncryptionMode.DATAGRAM) return EncryptionData.datagram()
    if (mode === EncryptionMode.DATAGRAM_RANDOM_SEQUENCE) {
      return EncryptionData.randomised()
    }

    return null
  }

  /**
   * Data read back from a dictionary, or null
   * @param entries values by dictionary key
   */
  public static parse(
    entries: ReadonlyMap<number, unknown>,
  ): EncryptionData | null {
    if (EncryptionData.fault(entries) !== null) return null

    const mode = entries.get(EncryptionDataKey.MODE)
    const first = entries.get(EncryptionDataKey.SECRET1)
    const second = entries.get(EncryptionDataKey.SECRET2)
    if (typeof mode !== 'number' || !(first instanceof Uint8Array)) return null

    return new EncryptionData(
      mode,
      Uint8Array.from(first),
      second instanceof Uint8Array ? Uint8Array.from(second) : null,
    )
  }

  /**
   * What is wrong with a dictionary, or null
   * @param entries values by dictionary key
   */
  public static fault(entries: ReadonlyMap<number, unknown>): string | null {
    const mode = entries.get(EncryptionDataKey.MODE)
    if (typeof mode !== 'number' || !Number.isInteger(mode)) {
      return 'Encryption mode is missing'
    }

    if (!EncryptionData.known(mode)) {
      return `Unknown Encryption mode ${String(mode)}`
    }

    if (!EncryptionData.secret(entries.get(EncryptionDataKey.SECRET1))) {
      return 'Encryption secret is missing'
    }

    const second = entries.get(EncryptionDataKey.SECRET2)
    if (EncryptionData.authenticated(mode) && !EncryptionData.secret(second)) {
      return 'Auth secret is missing'
    }

    if (second !== undefined && !EncryptionData.secret(second)) {
      return 'Auth secret is invalid'
    }

    return null
  }

  /**
   * Whether a mode comes with a MAC secret
   * @param mode one of the encryption modes
   */
  public static authenticated(mode: number): boolean {
    return (
      mode === EncryptionMode.DATAGRAM ||
      mode === EncryptionMode.DATAGRAM_RANDOM_SEQUENCE
    )
  }

  /**
   * Whether a mode encrypts whole datagrams
   * @param mode one of the encryption modes
   */
  public static datagrams(mode: number): boolean {
    return mode !== EncryptionMode.PAYLOAD && EncryptionData.known(mode)
  }

  /**
   * Whether a number is one of the encryption modes
   * @param mode number to look up
   */
  private static known(mode: number): boolean {
    return Object.values<number>(EncryptionMode).includes(mode)
  }

  /**
   * Whether a value is a secret of the right length
   * @param value what a dictionary held
   */
  private static secret(value: unknown): boolean {
    return (
      value instanceof Uint8Array && value.length === EncryptionData.SECRET_SIZE
    )
  }

  /**
   * The dictionary a response carries, by key
   */
  public entries(): Map<number, number | Uint8Array> {
    const entries = new Map<number, number | Uint8Array>([
      [EncryptionDataKey.MODE, this.mode],
      [EncryptionDataKey.SECRET1, this.encryptionSecret],
    ])
    if (this.authSecret !== null) {
      entries.set(EncryptionDataKey.SECRET2, this.authSecret)
    }

    return entries
  }
}
