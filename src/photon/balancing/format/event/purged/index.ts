/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { CacheSlicePurgedEvent } from '../../../packet/event/purged/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'

/**
 * A cache slice was thrown away
 * @class
 */
export class CacheSlicePurgedEventFormat implements BalancingFormat<CacheSlicePurgedEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.CACHE_SLICE_PURGED

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CacheSlicePurgedEvent> =
    CacheSlicePurgedEvent

  /**
   * Carries no parameters
   */
  public read(): CacheSlicePurgedEvent {
    return CacheSlicePurgedEvent.of()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
