import type { PhotonValue } from '../../../../binary/value/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Hands a client a renewed token
 * @class
 */
export class AuthEvent extends PacketAdapter {
  /**
   * The renewed token, or null
   */
  public readonly token: PhotonValue | null

  /**
   * @param token the renewed token, or null
   */
  private constructor(token: PhotonValue | null) {
    super()

    this.token = token
  }

  /**
   * An event with a fresh token
   * @param token the renewed token, or null
   */
  public static of(token: PhotonValue | null): AuthEvent {
    return new AuthEvent(token)
  }
}
