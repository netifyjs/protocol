import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks to leave the room
 * @class
 */
export class LeaveRequest extends PacketAdapter {
  /**
   * Whether the actor keeps its seat
   */
  public readonly isInactive: boolean

  /**
   * Web flags for forwarding to a web service, or null
   */
  public readonly webFlags: number | null

  /**
   * @param isInactive whether the actor keeps its seat
   * @param webFlags web flags for forwarding to a web service, or null
   */
  private constructor(isInactive: boolean, webFlags: number | null) {
    super()

    this.isInactive = isInactive
    this.webFlags = webFlags
  }

  /**
   * A request to leave
   * @param isInactive whether the actor keeps its seat
   * @param webFlags web flags for forwarding to a web service, or null
   */
  public static of(
    isInactive = false,
    webFlags: number | null = null,
  ): LeaveRequest {
    return new LeaveRequest(isInactive, webFlags)
  }
}
