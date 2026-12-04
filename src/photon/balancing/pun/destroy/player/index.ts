import { PhotonValue } from '../../../../binary/value/index.ts'
import { ByteKeys } from '../../keys/index.ts'

/**
 * The content of a destroy player event
 * @class
 */
export class DestroyPlayer {
  /**
   * Stands for every player
   */
  public static readonly EVERYONE: number = -1

  /**
   * Actor whose objects go, negative for everyone's
   */
  public readonly actorNumber: number

  /**
   * @param actorNumber actor whose objects go, negative for everyone's
   */
  private constructor(actorNumber: number) {
    this.actorNumber = actorNumber
  }

  /**
   * The end of one player's objects
   * @param actorNumber actor whose objects go, negative for everyone's
   */
  public static of(actorNumber: number): DestroyPlayer {
    return new DestroyPlayer(actorNumber)
  }

  /**
   * The player named in an event's content, or null
   * @param data content of a destroy player event, or null
   */
  public static read(data: PhotonValue | null): DestroyPlayer | null {
    const table = data?.table() ?? null
    const actorNumber = table === null ? null : ByteKeys.int(table, 0)

    return actorNumber === null ? null : new DestroyPlayer(actorNumber)
  }

  /**
   * The Hashtable a client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.hashtable(
      ByteKeys.table([[0, PhotonValue.int(this.actorNumber)]]),
    )
  }
}
