import type { PhotonHashtable } from '../../../../../binary/hashtable/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks to change room or actor properties
 * @class
 */
export class SetPropertiesRequest extends PacketAdapter {
  /**
   * Keys to change with their new values
   */
  public readonly properties: PhotonHashtable

  /**
   * Actor the properties belong to, or zero for the room
   */
  public readonly actorNumber: number

  /**
   * Whether others hear about the change
   */
  public readonly broadcast: boolean

  /**
   * Values the keys must have now, or null
   */
  public readonly expectedValues: PhotonHashtable | null

  /**
   * Web flags for forwarding to a web service, or null
   */
  public readonly webFlags: number | null

  /**
   * @param properties keys to change with their new values
   * @param actorNumber actor the properties belong to, or zero for the room
   * @param broadcast whether others hear about the change
   * @param expectedValues values the keys must have now, or null
   * @param webFlags web flags for forwarding to a web service, or null
   */
  private constructor(
    properties: PhotonHashtable,
    actorNumber: number,
    broadcast: boolean,
    expectedValues: PhotonHashtable | null,
    webFlags: number | null,
  ) {
    super()

    this.properties = properties
    this.actorNumber = actorNumber
    this.broadcast = broadcast
    this.expectedValues = expectedValues
    this.webFlags = webFlags
  }

  /**
   * A request with every part given
   * @param properties keys to change with their new values
   * @param actorNumber actor the properties belong to, or zero for the room
   * @param broadcast whether others hear about the change
   * @param expectedValues values the keys must have now, or null
   * @param webFlags web flags for forwarding to a web service, or null
   */
  public static of(
    properties: PhotonHashtable,
    actorNumber = 0,
    broadcast = false,
    expectedValues: PhotonHashtable | null = null,
    webFlags: number | null = null,
  ): SetPropertiesRequest {
    return new SetPropertiesRequest(
      properties,
      actorNumber,
      broadcast,
      expectedValues,
      webFlags,
    )
  }

  /**
   * A change to room properties
   * @param properties keys to change with their new values
   * @param expectedValues values the keys must have now, or null
   * @param webFlags web flags for forwarding to a web service, or null
   */
  public static room(
    properties: PhotonHashtable,
    expectedValues: PhotonHashtable | null = null,
    webFlags: number | null = null,
  ): SetPropertiesRequest {
    return SetPropertiesRequest.of(
      properties,
      0,
      true,
      expectedValues,
      webFlags,
    )
  }

  /**
   * A change to one actor's properties
   * @param actorNumber actor the properties belong to
   * @param properties keys to change with their new values
   * @param expectedValues values the keys must have now, or null
   * @param webFlags web flags for forwarding to a web service, or null
   */
  public static actor(
    actorNumber: number,
    properties: PhotonHashtable,
    expectedValues: PhotonHashtable | null = null,
    webFlags: number | null = null,
  ): SetPropertiesRequest {
    return SetPropertiesRequest.of(
      properties,
      actorNumber,
      true,
      expectedValues,
      webFlags,
    )
  }
}
