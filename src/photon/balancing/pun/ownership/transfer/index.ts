import { Shape } from '../../../../binary/shape/index.ts'
import { PhotonValue } from '../../../../binary/value/index.ts'
import { ByteKeys } from '../../keys/index.ts'

/**
 * The content of an ownership transfer event
 * @class
 */
export class OwnershipTransfer {
  /**
   * View that changes owner
   */
  public readonly viewId: number

  /**
   * Actor that owns it from now on
   */
  public readonly newOwner: number

  /**
   * @param viewId view that changes owner
   * @param newOwner actor that owns it from now on
   */
  private constructor(viewId: number, newOwner: number) {
    this.viewId = viewId
    this.newOwner = newOwner
  }

  /**
   * A transfer of one view
   * @param viewId view that changes owner
   * @param newOwner actor that owns it from now on
   */
  public static of(viewId: number, newOwner: number): OwnershipTransfer {
    return new OwnershipTransfer(viewId, newOwner)
  }

  /**
   * The transfer inside an event's content, or null
   * @param data content of an ownership transfer event, or null
   */
  public static read(data: PhotonValue | null): OwnershipTransfer | null {
    const [viewId, newOwner] = ByteKeys.ints(data) ?? []
    if (viewId === undefined || newOwner === undefined) return null

    return new OwnershipTransfer(viewId, newOwner)
  }

  /**
   * The int array a client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.array(Shape.int(), [this.viewId, this.newOwner])
  }
}
