import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { ItemVariable } from '../../../entity/variable/item/index.ts'
import { SetMMOItemVariablesEvent } from '../../../packet/event/item/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Variables that changed on an item in an MMO room
 * @class
 */
export class SetMMOItemVariablesEventFormat implements X2Format<SetMMOItemVariablesEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1007

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetMMOItemVariablesEvent> =
    SetMMOItemVariablesEvent

  /**
   * Reads the room, the item and the changed variables
   * @param params the message's parameters
   */
  public read(params: SfsObject): SetMMOItemVariablesEvent {
    return SetMMOItemVariablesEvent.of(
      params.getNumber('r') ?? -1,
      params.getNumber('i') ?? -1,
      ItemVariable.fromList(params.getSfsArray('v')),
    )
  }

  /**
   * Writes the room, the item and the changed variables
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: SetMMOItemVariablesEvent, params: SfsObject): void {
    params
      .putInt('r', packet.room)
      .putInt('i', packet.item)
      .putSfsArray('v', ItemVariable.toList(packet.variables))
  }
}
