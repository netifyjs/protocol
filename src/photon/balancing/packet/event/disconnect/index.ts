import type { PhotonValue } from '../../../../binary/value/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * The old Hive notice that a peer gets disconnected
 * @class
 */
export class DisconnectEvent extends PacketAdapter {
  /**
   * Why the server hangs up, or null
   */
  public readonly reason: PhotonValue | null

  /**
   * @param reason why the server hangs up, or null
   */
  private constructor(reason: PhotonValue | null) {
    super()

    this.reason = reason
  }

  /**
   * A disconnect notice
   * @param reason why the server hangs up, or null
   */
  public static of(reason: PhotonValue | null = null): DisconnectEvent {
    return new DisconnectEvent(reason)
  }
}
