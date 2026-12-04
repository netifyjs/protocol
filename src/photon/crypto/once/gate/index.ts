import { EncryptionData } from '../../data/index.ts'
import { EncryptionMode } from '../../mode/index.ts'
import { Refusal } from '../../refusal/index.ts'
import type { OnceRequest } from '../request/index.ts'

/**
 * Decides on a Name Server whether a client may authenticate once
 * @class
 */
export class OnceGate {
  /**
   * Modes that can be set up at all
   */
  public static readonly SUPPORTED: readonly number[] = [
    EncryptionMode.PAYLOAD,
    EncryptionMode.DATAGRAM,
    EncryptionMode.DATAGRAM_RANDOM_SEQUENCE,
  ]

  /**
   * Modes clients may ask for
   */
  private readonly modes: readonly number[]

  /**
   * @param modes modes clients may ask for
   */
  public constructor(modes: readonly number[] = OnceGate.SUPPORTED) {
    this.modes = modes.filter((mode: number): boolean =>
      OnceGate.SUPPORTED.includes(mode),
    )
  }

  /**
   * Why a request is turned away, or null
   * @param request what the client asked for
   * @param secured whether the request was encrypted or came over TLS
   */
  public refusal(request: OnceRequest, secured: boolean): Refusal | null {
    if (!secured) return Refusal.insecureChannel()
    if (!this.modes.includes(request.encryptionMode)) {
      return Refusal.unsupportedMode(request.encryptionMode)
    }

    return null
  }

  /**
   * Fresh mode and secrets for a request that passed
   * @param request what the client asked for
   */
  public encryption(request: OnceRequest): EncryptionData {
    const data = this.modes.includes(request.encryptionMode)
      ? EncryptionData.generate(request.encryptionMode)
      : null
    if (data === null) throw new Error('Encryption mode is not supported')

    return data
  }
}
