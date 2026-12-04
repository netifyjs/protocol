import { PhotonValue } from '../../../binary/value/index.ts'
import { ByteKeys } from '../keys/index.ts'

/**
 * The content of PUN Classic's assign master event
 * @class
 */
export class AssignMaster {
  /**
   * Actor that becomes master client
   */
  public readonly actorNumber: number

  /**
   * @param actorNumber actor that becomes master client
   */
  private constructor(actorNumber: number) {
    this.actorNumber = actorNumber
  }

  /**
   * A new master client
   * @param actorNumber actor that becomes master client
   */
  public static of(actorNumber: number): AssignMaster {
    return new AssignMaster(actorNumber)
  }

  /**
   * The master client named in an event's content, or null
   * @param data content of an assign master event, or null
   */
  public static read(data: PhotonValue | null): AssignMaster | null {
    const table = data?.table() ?? null
    const actorNumber = table === null ? null : ByteKeys.int(table, 1)

    return actorNumber === null ? null : new AssignMaster(actorNumber)
  }

  /**
   * The Hashtable a client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.hashtable(
      ByteKeys.table([[1, PhotonValue.int(this.actorNumber)]]),
    )
  }
}
