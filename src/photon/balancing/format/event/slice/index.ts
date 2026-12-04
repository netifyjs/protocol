import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { CacheSliceChangedEvent } from '../../../packet/event/slice/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The event cache moved to another slice
 * @class
 */
export class CacheSliceChangedEventFormat implements BalancingFormat<CacheSliceChangedEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.CACHE_SLICE_CHANGED

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CacheSliceChangedEvent> =
    CacheSliceChangedEvent

  /**
   * Reads the slice and who changed it
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): CacheSliceChangedEvent {
    return CacheSliceChangedEvent.of(
      reader
        .require(ParameterCode.CACHE_SLICE_INDEX)
        .int(ParameterCode.CACHE_SLICE_INDEX) ?? 0,
      reader.int(ParameterCode.ACTOR_NUMBER) ?? 0,
    )
  }

  /**
   * Writes the slice and who changed it
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: CacheSliceChangedEvent, writer: ParameterWriter): void {
    writer
      .int(ParameterCode.ACTOR_NUMBER, packet.actorNumber)
      .int(ParameterCode.CACHE_SLICE_INDEX, packet.sliceIndex)
  }
}
