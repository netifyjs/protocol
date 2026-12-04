import type { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a room that properties changed
 * @class
 */
export class PropertiesChangedEvent extends PacketAdapter {
  /**
   * Actor that made the change, or zero
   */
  public readonly actorNumber: number

  /**
   * Actor whose properties changed, or zero for the room
   */
  public readonly targetActorNumber: number

  /**
   * Changed keys with their new values
   */
  public readonly properties: PhotonHashtable

  /**
   * @param actorNumber actor that made the change, or zero
   * @param targetActorNumber actor whose properties changed, or zero for the room
   * @param properties changed keys with their new values
   */
  private constructor(
    actorNumber: number,
    targetActorNumber: number,
    properties: PhotonHashtable,
  ) {
    super()

    this.actorNumber = actorNumber
    this.targetActorNumber = targetActorNumber
    this.properties = properties
  }

  /**
   * An event about one change
   * @param actorNumber actor that made the change, or zero
   * @param targetActorNumber actor whose properties changed, or zero for the room
   * @param properties changed keys with their new values
   */
  public static of(
    actorNumber: number,
    targetActorNumber: number,
    properties: PhotonHashtable,
  ): PropertiesChangedEvent {
    return new PropertiesChangedEvent(
      actorNumber,
      targetActorNumber,
      properties,
    )
  }
}
