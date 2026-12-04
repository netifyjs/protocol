import { PhotonValue } from '../../../../binary/value/index.ts'
import { ByteKeys } from '../../keys/index.ts'

/**
 * The content of a destroy event
 * @class
 */
export class Destroy {
  /**
   * Instantiation id of the object, or view id of a scene view
   */
  public readonly id: number

  /**
   * @param id instantiation id of the object, or view id of a scene view
   */
  private constructor(id: number) {
    this.id = id
  }

  /**
   * The end of one object
   * @param id instantiation id of the object, or view id of a scene view
   */
  public static of(id: number): Destroy {
    return new Destroy(id)
  }

  /**
   * The object named in an event's content, or null
   * @param data content of a destroy event, or null
   */
  public static read(data: PhotonValue | null): Destroy | null {
    const table = data?.table() ?? null
    const id = table === null ? null : ByteKeys.int(table, 0)

    return id === null ? null : new Destroy(id)
  }

  /**
   * The Hashtable a client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.hashtable(
      ByteKeys.table([[0, PhotonValue.int(this.id)]]),
    )
  }
}
