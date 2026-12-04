import type { PhotonValue } from '../../../../binary/value/index.ts'
import { EventCaching } from '../../../code/caching/index.ts'
import { ReceiverGroup } from '../../../code/receiver/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks the room to pass an event on, or to change its event cache
 * @class
 */
export class RaiseEventRequest extends PacketAdapter {
  /**
   * Code the event goes out with
   */
  public readonly eventCode: number

  /**
   * Content of the event, or null
   */
  public readonly data: PhotonValue | null

  /**
   * One of the caching options
   */
  public readonly caching: number

  /**
   * One of the receiver groups
   */
  public readonly receiverGroup: number

  /**
   * Actor numbers to send to, or null
   */
  public readonly actors: readonly number[] | null

  /**
   * Interest group to send to, or zero
   */
  public readonly group: number

  /**
   * Web flags for forwarding to a web service, or null
   */
  public readonly webFlags: number | null

  /**
   * Index for the slice operations, or null
   */
  public readonly cacheSliceIndex: number | null

  /**
   * Whether the event skips the send queue
   */
  public readonly flush: boolean

  /**
   * Name of the room, or null
   */
  public readonly roomName: string | null

  /**
   * @param eventCode code the event goes out with
   * @param data content of the event, or null
   * @param caching one of the caching options
   * @param receiverGroup one of the receiver groups
   * @param actors actor numbers to send to, or null
   * @param group interest group to send to, or zero
   * @param webFlags web flags for forwarding to a web service, or null
   * @param cacheSliceIndex index for the slice operations, or null
   * @param flush whether the event skips the send queue
   * @param roomName name of the room, or null
   */
  private constructor(
    eventCode: number,
    data: PhotonValue | null,
    caching: number,
    receiverGroup: number,
    actors: readonly number[] | null,
    group: number,
    webFlags: number | null,
    cacheSliceIndex: number | null,
    flush: boolean,
    roomName: string | null,
  ) {
    super()

    this.eventCode = eventCode
    this.data = data
    this.caching = caching
    this.receiverGroup = receiverGroup
    this.actors = actors
    this.group = group
    this.webFlags = webFlags
    this.cacheSliceIndex = cacheSliceIndex
    this.flush = flush
    this.roomName = roomName
  }

  /**
   * A request with every part given
   * @param eventCode code the event goes out with
   * @param data content of the event, or null
   * @param caching one of the caching options
   * @param receiverGroup one of the receiver groups
   * @param actors actor numbers to send to, or null
   * @param group interest group to send to, or zero
   * @param webFlags web flags for forwarding to a web service, or null
   * @param cacheSliceIndex index for the slice operations, or null
   * @param flush whether the event skips the send queue
   * @param roomName name of the room, or null
   */
  public static of(
    eventCode: number,
    data: PhotonValue | null = null,
    caching: number = EventCaching.DO_NOT_CACHE,
    receiverGroup: number = ReceiverGroup.OTHERS,
    actors: readonly number[] | null = null,
    group = 0,
    webFlags: number | null = null,
    cacheSliceIndex: number | null = null,
    flush = false,
    roomName: string | null = null,
  ): RaiseEventRequest {
    return new RaiseEventRequest(
      eventCode,
      data,
      caching,
      receiverGroup,
      actors,
      group,
      webFlags,
      cacheSliceIndex,
      flush,
      roomName,
    )
  }

  /**
   * An event for a few actors
   * @param eventCode code the event goes out with
   * @param data content of the event, or null
   * @param actors actor numbers to send to
   */
  public static toActors(
    eventCode: number,
    data: PhotonValue | null,
    actors: readonly number[],
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      eventCode,
      data,
      EventCaching.DO_NOT_CACHE,
      ReceiverGroup.OTHERS,
      actors,
    )
  }

  /**
   * An event for one interest group
   * @param eventCode code the event goes out with
   * @param data content of the event, or null
   * @param group interest group to send to
   */
  public static toGroup(
    eventCode: number,
    data: PhotonValue | null,
    group: number,
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      eventCode,
      data,
      EventCaching.DO_NOT_CACHE,
      ReceiverGroup.OTHERS,
      null,
      group,
    )
  }

  /**
   * A request to drop matching events from the room cache
   * @param eventCode code to match, or zero for any
   * @param data content to match, or null
   * @param actors actor numbers to match, or null
   */
  public static removal(
    eventCode: number,
    data: PhotonValue | null = null,
    actors: readonly number[] | null = null,
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      eventCode,
      data,
      EventCaching.REMOVE_FROM_ROOM_CACHE,
      ReceiverGroup.OTHERS,
      actors,
    )
  }

  /**
   * A request that changes the cache and sends nothing
   * @param caching one of the caching options
   * @param cacheSliceIndex index for the slice operations, or null
   */
  public static cache(
    caching: number,
    cacheSliceIndex: number | null = null,
  ): RaiseEventRequest {
    return RaiseEventRequest.of(
      0,
      null,
      caching,
      ReceiverGroup.OTHERS,
      null,
      0,
      null,
      cacheSliceIndex,
    )
  }
}
