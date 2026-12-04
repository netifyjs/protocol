import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCaching } from '../../../code/caching/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { ReceiverGroup } from '../../../code/receiver/index.ts'
import { RaiseEventRequest } from '../../../packet/raise/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * An event raised by a client
 * @class
 */
export class RaiseEventRequestFormat implements BalancingFormat<RaiseEventRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.RAISE_EVENT

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<RaiseEventRequest> = RaiseEventRequest

  /**
   * Caching options a client sends without an event code
   */
  private static readonly bare: readonly number[] = [
    EventCaching.REMOVE_FROM_ROOM_CACHE_FOR_ACTORS_LEFT,
    EventCaching.SLICE_INCREASE_INDEX,
    EventCaching.SLICE_SET_INDEX,
    EventCaching.SLICE_PURGE_INDEX,
    EventCaching.SLICE_PURGE_UP_TO_INDEX,
  ]

  /**
   * Reads the event, its targets and its caching
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): RaiseEventRequest {
    return RaiseEventRequest.of(
      reader.byte(ParameterCode.CODE) ?? 0,
      reader.value(ParameterCode.DATA),
      reader.byte(ParameterCode.CACHE) ?? EventCaching.DO_NOT_CACHE,
      reader.byte(ParameterCode.RECEIVER_GROUP) ?? ReceiverGroup.OTHERS,
      reader.ints(ParameterCode.ACTOR_LIST),
      reader.byte(ParameterCode.GROUP) ?? 0,
      reader.convertible(ParameterCode.EVENT_FORWARD),
      reader.int(ParameterCode.CACHE_SLICE_INDEX),
      reader.flag(ParameterCode.FLUSH) ?? false,
      reader.text(ParameterCode.ROOM_NAME),
    )
  }

  /**
   * Writes the parameters a client would send
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: RaiseEventRequest, writer: ParameterWriter): void {
    const bare = RaiseEventRequestFormat.bare.includes(packet.caching)

    writer
      .byte(ParameterCode.CODE, bare ? null : packet.eventCode)
      .value(ParameterCode.DATA, packet.data)
      .byte(
        ParameterCode.CACHE,
        packet.caching === EventCaching.DO_NOT_CACHE ? null : packet.caching,
      )
      .byte(
        ParameterCode.RECEIVER_GROUP,
        packet.receiverGroup === ReceiverGroup.OTHERS
          ? null
          : packet.receiverGroup,
      )
      .ints(ParameterCode.ACTOR_LIST, packet.actors)
      .byte(ParameterCode.GROUP, packet.group === 0 ? null : packet.group)
      .byte(ParameterCode.EVENT_FORWARD, packet.webFlags)
      .int(ParameterCode.CACHE_SLICE_INDEX, packet.cacheSliceIndex)
      .flag(ParameterCode.FLUSH, packet.flush ? true : null)
      .text(ParameterCode.ROOM_NAME, packet.roomName)
  }
}
