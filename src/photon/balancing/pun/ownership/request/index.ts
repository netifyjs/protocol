import { Shape } from '../../../../binary/shape/index.ts'
import { PhotonValue } from '../../../../binary/value/index.ts'
import { ByteKeys } from '../../keys/index.ts'

/**
 * The content of an ownership request event
 * @class
 */
export class OwnershipRequest {
  /**
   * View somebody wants
   */
  public readonly viewId: number

  /**
   * Actor the sender believes owns it
   */
  public readonly fromOwner: number

  /**
   * @param viewId view somebody wants
   * @param fromOwner actor the sender believes owns it
   */
  private constructor(viewId: number, fromOwner: number) {
    this.viewId = viewId
    this.fromOwner = fromOwner
  }

  /**
   * A request for one view
   * @param viewId view somebody wants
   * @param fromOwner actor the sender believes owns it
   */
  public static of(viewId: number, fromOwner: number): OwnershipRequest {
    return new OwnershipRequest(viewId, fromOwner)
  }

  /**
   * The request inside an event's content, or null
   * @param data content of an ownership request event, or null
   */
  public static read(data: PhotonValue | null): OwnershipRequest | null {
    const [viewId, fromOwner] = ByteKeys.ints(data) ?? []
    if (viewId === undefined || fromOwner === undefined) return null

    return new OwnershipRequest(viewId, fromOwner)
  }

  /**
   * The int array a client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.array(Shape.int(), [this.viewId, this.fromOwner])
  }
}
