import type { PhotonValue } from '../../../../binary/value/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * An event a client raised, passed on as it came
 * @class
 */
export class CustomEvent extends PacketAdapter {
  /**
   * Event code the client raised
   */
  public readonly code: number

  /**
   * Actor number of whoever raised it
   */
  public readonly sender: number

  /**
   * Content of the event, or null
   */
  public readonly data: PhotonValue | null

  /**
   * @param code event code the client raised
   * @param sender actor number of whoever raised it
   * @param data content of the event, or null
   */
  private constructor(code: number, sender: number, data: PhotonValue | null) {
    super()

    this.code = code
    this.sender = sender
    this.data = data
  }

  /**
   * An event with the content it was raised with
   * @param code event code the client raised
   * @param sender actor number of whoever raised it
   * @param data content of the event, or null
   */
  public static of(
    code: number,
    sender: number,
    data: PhotonValue | null = null,
  ): CustomEvent {
    return new CustomEvent(code, sender, data)
  }
}
